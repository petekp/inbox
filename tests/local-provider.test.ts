import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { REMOTE_PRESS_EXPIRY_MS } from '../core/domain/preconditions'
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
import type { RegistryEntry } from '../core/runtime/session-registry'
import { emptySession } from '../core/view/session-files'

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
})
