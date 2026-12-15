import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { REMOTE_PRESS_EXPIRY_MS, refusal, rowVersion, withRemoteExpiry } from '../core/domain/preconditions'
import { sessionKeyOf, type SessionSummary } from '../core/domain/session-tree'
import { herdrEnvelope } from '../core/remote/herdr-envelope'
import { pressFile } from '../core/remote/herdr-press-file'
import {
  createLocalProvider,
  localStateFolder,
  localSummariesFolder,
  writeLocalSummary,
  type LocalProviderFiles,
} from '../core/remote/local-provider'
import { federateProviders, type SessionProvider } from '../core/remote/session-provider'
import { writeSessionSummary, type SummaryFiles } from '../core/remote/session-summary'
import { sessionSummaryOf } from '../core/remote/summary'
import type { RegistryEntry } from '../core/runtime/session-registry'
import { buildScopedView } from '../core/view/scoped-view'
import { scopedAskButtons } from '../core/view/scoped-plan'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'

function memoryFiles(live: ReadonlySet<number>): {
  files: LocalProviderFiles
  data: Map<string, string>
  writes: number
} {
  const data = new Map<string, string>()
  const state = { writes: 0 }
  const files: LocalProviderFiles = {
    list: async folder => {
      const prefix = `${folder}/`
      return [...data.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
    },
    read: async path => data.get(path) ?? null,
    write: async (path, text) => {
      state.writes++
      data.set(path, text)
    },
    move: async (from, to) => {
      const val = data.get(from)
      if (val === undefined) throw new Error(`missing ${from}`)
      data.set(to, val)
      data.delete(from)
    },
    remove: async path => {
      data.delete(path)
    },
    livePids: async pids => new Set(pids.filter(p => live.has(p))),
  }
  return {
    files,
    data,
    get writes() {
      return state.writes
    },
  }
}

function sampleSummary(sessionId: string, pid: number, writtenAt = 1_000): SessionSummary {
  return {
    format: 1,
    sessionKey: sessionKeyOf('local', 'host-a', sessionId),
    sessionId,
    provider: 'local',
    client: 'claude-code',
    host: 'host-a',
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt,
    pid,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

describe('local-provider', () => {
  test('resolves localStateFolder and writes/lists compact summaries, skips redundant writes, and prunes dead pids', async () => {
    expect(localStateFolder({ XDG_STATE_HOME: '/tmp/xdg' })).toBe('/tmp/xdg/inbox')
    expect(localStateFolder({ HOME: '/home/person' })).toBe('/home/person/.local/state/inbox')

    const mem = memoryFiles(new Set([101]))
    const stateDir = '/tmp/xdg/inbox'
    const sLive = sampleSummary('11111111', 101, 1_000)
    const sDead = sampleSummary('22222222', 202, 1_000)

    await writeLocalSummary(mem.files, stateDir, sLive)
    const writesAfterFirst = mem.writes
    await writeLocalSummary(mem.files, stateDir, { ...sLive, writtenAt: 2_000 })
    expect(mem.writes).toBe(writesAfterFirst)
    await writeLocalSummary(mem.files, stateDir, sDead)

    // Add a registry-only session from Codex with no summary file yet
    const regOnly: RegistryEntry = {
      format: 1,
      host: 'codex',
      sessionId: '33333333',
      agent: 'Codex',
      title: null,
      projectFolder: '/repo/codex-proj',
      pid: 101,
      startedAt: 500,
      writtenAt: 1_500,
      isTurnRunning: true,
      counts: { needsYou: 1, findings: 0, prs: 0 },
      version: '1',
      herdr: null,
    }
    mem.data.set(`${stateDir}/registry/codex-33333333.json`, JSON.stringify(regOnly))

    const woke: string[] = []
    const session = emptySession()
    mem.data.set(
      '/pub/11111111.json',
      JSON.stringify(
        herdrEnvelope(
          { host: 'claude-code', agent: 'Claude', sessionId: '11111111', terminal: 't1', writtenAt: 1_000 },
          session,
        ),
      ),
    )

    const provider = createLocalProvider({
      files: mem.files,
      stateFolder: stateDir,
      publishedSessionsDir: '/pub',
      onWake: async (s, pressId) => {
        woke.push(`${s.sessionId}:${pressId}`)
      },
    })

    const listed = await provider.list()
    expect(listed.summaries.map(s => s.sessionId).sort()).toEqual(['11111111', '33333333'])
    expect(mem.data.has(`${localSummariesFolder(stateDir)}/claude-code-22222222.json`)).toBe(false)

    expect(await provider.view(sLive.sessionKey)).not.toBeNull()

    const now = 50_000
    const outcome = await provider.apply(sLive.sessionKey, { action: 'done', id: 'i1' }, [], now)
    expect(outcome.is).toBe('taken')
    expect(woke).toHaveLength(1)

    const writtenPressKey = [...mem.data.keys()].find(k => k.startsWith(`${stateDir}/presses/11111111/`))
    expect(writtenPressKey).toBeDefined()
    const parsed = pressFile(mem.data.get(writtenPressKey!)!)
    expect(parsed.ok).toBe(true)
    if (parsed.ok && 'when' in parsed.file) {
      expect(parsed.file.when).toEqual([{ kind: 'expires-at', at: now + REMOTE_PRESS_EXPIRY_MS }])
    }
  })

  test('reports honest tri-state press outcomes for write vs move failures and federateProviders isolates broken providers', async () => {
    const s = sampleSummary('11111111', 101)
    let failWrite = true
    const mem = memoryFiles(new Set([101]))
    const flakyFiles: LocalProviderFiles = {
      ...mem.files,
      write: async (path, text) => {
        if (failWrite) throw new Error('permission denied')
        return mem.files.write(path, text)
      },
      move: async () => {
        throw new Error('i/o reset mid-rename')
      },
    }
    await mem.files.write(`${localSummariesFolder('/state')}/claude-code-11111111.json`, JSON.stringify(s))
    const local = createLocalProvider({ files: flakyFiles, stateFolder: '/state' })
    await local.list()

    const denied = await local.apply(s.sessionKey, { action: 'done', id: 'i1' }, [], 1_000)
    expect(denied).toEqual({ is: 'not-taken', reason: 'permission denied' })

    failWrite = false
    const uncertain = await local.apply(s.sessionKey, { action: 'done', id: 'i1' }, [], 1_000)
    expect(uncertain.is).toBe('unknown')

    const broken: SessionProvider = {
      id: 'remote-ssh',
      list: async () => {
        throw new Error('tailscale offline')
      },
      view: async () => null,
      apply: async () => ({ is: 'not-taken', reason: 'offline' }),
    }
    const richLocal = sampleSummary('11111111', 101, 2_000)
    const richHerdr: SessionSummary = {
      ...richLocal,
      provider: 'herdr',
      sessionKey: sessionKeyOf('herdr', 'host-a', '11111111'),
      explicitParentKey: 'herdr:host-a:coord',
      capabilities: { canFocus: true, remoteActions: ['answer', 'done'] },
    }
    let focusedKey = ''
    const herdrMock: SessionProvider = {
      id: 'herdr',
      list: async () => ({ summaries: [richHerdr], degraded: [] }),
      view: async () => null,
      apply: async (_k, _p, when) => {
        expect(when.some(c => c.kind === 'expires-at')).toBe(true)
        return { is: 'taken', pressId: 'p1' }
      },
      focus: async key => {
        focusedKey = key
        return true
      },
    }
    const fed = federateProviders([local, broken, herdrMock])
    const res = await fed.list()
    expect(res.degraded).toHaveLength(1)
    expect(res.summaries).toHaveLength(1)
    expect(res.summaries[0]?.sessionKey).toBe(richHerdr.sessionKey)
    expect(await fed.focus?.(richHerdr.sessionKey)).toBe(true)
    expect(focusedKey).toBe(richHerdr.sessionKey)
    expect((await fed.apply(richHerdr.sessionKey, { action: 'done', id: 'i1' }, [], 5_000)).is).toBe('taken')
  })

  test('registry fallback uses host machine, newer empty snapshot beats older ask, cold apply succeeds, and malformed files do not crash list', async () => {
    const mem = memoryFiles(new Set([101]))
    await mem.files.write(
      '/state/registry/claude-code-s1.json',
      JSON.stringify({
        format: 1,
        sessionId: 's1',
        host: 'claude-code',
        agent: 'Claude',
        projectFolder: '/repo/inbox',
        pid: 101,
        isTurnRunning: false,
        counts: { needsYou: 0, findings: 0, prs: 0 },
        writtenAt: 1000,
      }),
    )
    // Truncated registry file and unreadable error must not crash list().
    await mem.files.write('/state/registry/corrupt.json', JSON.stringify({ format: 1, sessionId: 'bad', pid: 101 }))
    const files: LocalProviderFiles = {
      ...mem.files,
      read: async path => {
        if (path.endsWith('bad.json')) throw new Error('EACCES')
        return mem.files.read(path)
      },
    }
    await mem.files.write('/state/summaries/claude-code-bad.json', '{}')

    const coldLocal = createLocalProvider({ files, stateFolder: '/state', host: 'local' })
    // Cold apply before list() succeeds once summary exists.
    const coldSummary = sampleSummary('s1', 101, 2000)
    await writeLocalSummary(files, '/state', {
      ...coldSummary,
      sessionKey: sessionKeyOf('local', 'local', 's1'),
      host: 'local',
    })
    expect(
      (await coldLocal.apply(sessionKeyOf('local', 'local', 's1'), { action: 'done', id: 'i1' }, [], 2500)).is,
    ).toBe('taken')

    // Newer empty snapshot beats older non-empty snapshot, and losing parent key is remapped for children.
    const olderWithAsk = {
      ...sampleSummary('coord', 101, 1000),
      sessionKey: 'local:host-a:coord',
      asks: [
        {
          id: 'q1',
          kind: 'question' as const,
          title: 'Old ask',
          context: null,
          options: [],
          rec: null,
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: 900,
          holdsUp: [],
          actions: [],
        },
      ],
      counts: { needsYou: 1, findings: 0, prs: 0 },
      capabilities: { canFocus: true, remoteActions: [] },
    }
    const newerAnswered: SessionSummary = {
      ...olderWithAsk,
      provider: 'herdr',
      sessionKey: 'herdr:host-a:coord',
      writtenAt: 3000,
      asks: [],
      counts: { needsYou: 0, findings: 0, prs: 0 },
      capabilities: { canFocus: false, remoteActions: ['answer'] },
    }
    const childPointingToLosingKey: SessionSummary = {
      ...sampleSummary('child', 101, 3000),
      sessionKey: 'local:host-a:child',
      explicitParentKey: 'local:host-a:coord',
    }
    let focusedHostKey = ''
    const fed = federateProviders([
      {
        id: 'local',
        list: async () => ({ summaries: [olderWithAsk, childPointingToLosingKey], degraded: [] }),
        view: async () => null,
        apply: async () => ({ is: 'taken', pressId: 'p1' }),
        focus: async k => {
          focusedHostKey = k
          return true
        },
      },
      {
        id: 'herdr',
        list: async () => ({ summaries: [newerAnswered], degraded: [] }),
        view: async () => null,
        apply: async () => ({ is: 'taken', pressId: 'p2' }),
      },
    ])
    const listed = await fed.list()
    const mergedCoord = listed.summaries.find(s => s.sessionId === 'coord')
    const remappedChild = listed.summaries.find(s => s.sessionId === 'child')
    expect(mergedCoord?.asks).toEqual([])
    expect(remappedChild?.explicitParentKey).toBe('herdr:host-a:coord')
    expect(await fed.focus?.('herdr:host-a:coord')).toBe(true)
    expect(focusedHostKey).toBe('local:host-a:coord')
  })

  test('apply refuses ended PIDs, pressOutcomes keep newest 16, and SummaryAsk.at stays stable without timestamps', async () => {
    const livePids = new Set([101])
    const mem = memoryFiles(livePids)
    const stateDir = '/tmp/xdg/inbox'
    const s = sampleSummary('11111111', 101, 1_000)
    await writeLocalSummary(mem.files, stateDir, s)
    const provider = createLocalProvider({ files: mem.files, stateFolder: stateDir })
    await provider.list()

    livePids.delete(101)
    const endedOutcome = await provider.apply(s.sessionKey, { action: 'done', id: 'q1' }, [], 2_000)
    expect(endedOutcome).toEqual({ is: 'not-taken', reason: 'This session has ended.' })

    const base = emptySession()
    const sess = {
      ...base,
      ledger: {
        ...base.ledger,
        items: [
          {
            id: 'q1',
            kind: 'question' as const,
            label: '1',
            ask: 'Which branch?',
            options: ['Next', 'Main'],
            rec: 'Next',
            helps: [],
            turn: 1,
            at: null,
            from: 'record' as const,
          },
        ],
      },
    }
    const outcomes = Object.fromEntries(
      Array.from({ length: 18 }, (_, i) => [`p-${i}`, { outcome: 'applied' as const, at: 100 + i }]),
    )
    const builtA = sessionSummaryOf({
      sessionKey: s.sessionKey,
      sessionId: '11111111',
      provider: 'local',
      client: 'claude-code',
      host: 'local',
      name: 'app',
      project: '/repo/app',
      agent: 'Claude',
      writtenAt: 5_000,
      pid: 101,
      session: sess,
      view: sessionView(sess, 5_000, 5_000, NO_HOLDS),
      pressOutcomes: outcomes,
    })
    const builtB = sessionSummaryOf({
      sessionKey: s.sessionKey,
      sessionId: '11111111',
      provider: 'local',
      client: 'claude-code',
      host: 'local',
      name: 'app',
      project: '/repo/app',
      agent: 'Claude',
      writtenAt: 9_000,
      pid: 101,
      session: sess,
      view: sessionView(sess, 9_000, 5_000, NO_HOLDS),
      pressOutcomes: outcomes,
    })
    expect(builtA.asks[0]?.at).toBe(0)
    expect(builtB.asks[0]?.at).toBe(0)
    expect(Object.keys(builtA.pressOutcomes ?? {})).toHaveLength(16)
    expect(builtA.pressOutcomes?.['p-0']).toBeUndefined()
    expect(builtA.pressOutcomes?.['p-17']).toEqual({ outcome: 'applied', at: 117 })

    await writeLocalSummary(mem.files, stateDir, builtA)
    const writesAfterFirst = mem.writes
    await writeLocalSummary(mem.files, stateDir, builtB)
    expect(mem.writes).toBe(writesAfterFirst)
  })

  test('sessionSummaryOf stays compact and withRemoteExpiry enforces 2-minute deadline via refusal', () => {
    const now = 10_000
    const base = emptySession()
    const s = {
      ...base,
      ledger: {
        ...base.ledger,
        items: [
          {
            id: 'i1',
            kind: 'question' as const,
            label: '1',
            ask: 'Run integration tests?',
            options: ['Yes', 'No'],
            rec: 'Yes',
            recReason: 'Safer before merge',
            helps: [],
            turn: 1,
            at: now - 500,
            from: 'record' as const,
          },
        ],
      },
      stop: {
        kind: 'api-error' as const,
        apiError: { cause: 'overloaded' as const, text: null },
        detail: '',
        resets: null,
        at: now,
      },
    }
    const view = sessionView(s, now, 5_000, NO_HOLDS)
    const sum = sessionSummaryOf({
      sessionKey: 'local:host-a:s1',
      sessionId: 's1',
      provider: 'local',
      client: 'claude-code',
      host: 'host-a',
      name: 'Auth fix',
      project: '/repo/app',
      agent: 'Claude',
      writtenAt: now,
      session: s,
      view,
    })

    expect(JSON.stringify(sum).length).toBeLessThan(1_500)
    expect(sum.asks.map(a => a.id)).toEqual(['session', 'i1'])
    expect(sum.asks[0]?.actions).toEqual([])
    expect(sum.asks[1]?.rowVersion).toBe(rowVersion(s, 'i1'))

    const when = withRemoteExpiry([{ kind: 'row-version', row: 'i1', version: rowVersion(s, 'i1') }], now)
    expect(refusal(s, when, now + 60_000)).toBeNull()
    expect(refusal(s, when, now + REMOTE_PRESS_EXPIRY_MS)).toContain('too old')
  })

  test('sessionSummaryOf keeps every option a record allows, so a Group row offers a recommended eighth option first, with its label unmarked for a narrow line', () => {
    const now = 10_000
    const base = emptySession()
    const options = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']
    const s = {
      ...base,
      ledger: {
        ...base.ledger,
        items: [
          {
            ...{ id: 'i1', kind: 'question' as const, label: '1', ask: 'Which build?', options, rec: 'Eight' },
            ...{ helps: [], turn: 1, at: now - 500, from: 'record' as const },
          },
        ],
      },
    }
    const summary = sessionSummaryOf({
      ...{ sessionKey: 'herdr:local:s1', sessionId: 's1', provider: 'herdr', client: 'claude-code' },
      ...{ host: 'local', name: 'Builds', project: '/repo/app', agent: 'Claude', writtenAt: now },
      ...{ session: s, view: sessionView(s, now, 5_000, NO_HOLDS) },
    })
    const scoped = buildScopedView({ summaries: [summary], scope: { kind: 'all' } })
    const row = scoped.asks[0]
    if (!row) throw new Error('no ask row in All')

    expect(summary.asks[0]?.options).toEqual(options)
    expect(scopedAskButtons(row, false)[0]).toMatchObject({
      press: { action: 'answer', option: 'Eight' },
      label: 'Eight (recommended)',
      unmarkedLabel: 'Eight',
    })
    expect(scopedAskButtons(row, false)[1]).not.toHaveProperty('unmarkedLabel')
  })

  test('a summary rewritten while its old process is checked stays, for both the reader and a writer pruning ended processes', async () => {
    const stateDir = '/state'
    const resumedPath = `${localSummariesFolder(stateDir)}/claude-code-22222222.json`
    const setup = () => {
      const mem = memoryFiles(new Set([101]))
      mem.data.set(resumedPath, JSON.stringify(sampleSummary('22222222', 202, 1_000)))
      const livePids = async (pids: number[]) => {
        mem.data.set(resumedPath, JSON.stringify(sampleSummary('22222222', 303, 2_000)))
        return new Set(pids.filter(p => p === 101))
      }
      const pidOnDisk = () => JSON.parse(mem.data.get(resumedPath) ?? 'null')?.pid
      return { mem, files: { ...mem.files, livePids }, pidOnDisk }
    }

    const reader = setup()
    await createLocalProvider({ files: reader.files, stateFolder: stateDir }).list()
    expect(reader.pidOnDisk()).toBe(303)

    const writer = setup()
    const summaryFiles: SummaryFiles = {
      ...writer.files,
      removeFiles: async paths => void (await Promise.all(paths.map(writer.mem.files.remove))),
      removeEmptyFolder: async () => undefined,
      log: () => undefined,
    }
    const source = {
      client: 'claude-code' as const,
      sessionId: '11111111',
      agent: 'Claude',
      projectFolder: '/repo/app',
      remoteActions: [],
      openDialog: null,
      env: {},
    }
    const session = emptySession()
    const view = sessionView(session, 3_000, 5_000, NO_HOLDS)
    expect(await writeSessionSummary(summaryFiles, stateDir, source, session, view, 3_000, 101)).toBe(true)
    expect(writer.pidOnDisk()).toBe(303)
    expect([...writer.mem.data.keys()].filter(k => k.endsWith('.tmp'))).toEqual([])
  })
})
