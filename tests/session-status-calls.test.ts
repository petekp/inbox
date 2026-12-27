import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { withChild } from '../core/domain/status-children'
import { applyStatus } from '../core/domain/status-ops'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { STATUS_SYSTEM } from '../core/domain/status-prompt'
import { parseStatus } from '../core/domain/status'
import { emptySession } from '../core/view/session-files'
import { cleared, noteActivity, notePrompt, turnEnded, turnStarted } from '../core/runtime/session-turns'
import {
  appliedStatus,
  claimedStatusRefresh,
  failedStatus,
  forkedFrom,
  hasLedger,
  isUnseen,
  STATUS_REFRESH_MS,
} from '../core/runtime/session-status'
import { sessionView } from '../core/view/session-view'
import type { Session } from '../types'
import { askOverConversation, runUpdates } from '../core/runtime/session-host'
import {
  STATUS_RECORD_VERSION,
  statusCallPrompt,
  RECORDS_KEPT_MS,
  RECORDS_PER_SESSION,
  recordFileName,
  refreshStatus,
  writeStatusRecord,
} from '../core/runtime/status-records'
import type { StatusRecord, RecordFiles } from '../core/runtime/status-records'
import { footerError } from '../core/view/view'
import { NO_HOLDS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'
import { LEDGER_REPLY, finishTurn, answer } from './session-helpers'

const withStatus = (s: Session): Session => ({
  ...s,
  ledger: { ...EMPTY, overview: applyStatus(null, answer, 1000, new Set()) },
})

test('a Status answer is written to the ledger after later updates, only a catch-up answer clears a saved failure, and both are dropped when their update is gone', () => {
  const later = { ...emptySession(), presence: { ...emptySession().presence, turnsApplied: 5 } }
  const failed = failedStatus(later, 'The person wants a CLI.', 3, 900)

  expect(failed.overviewFailure).toEqual({ at: 900, cause: 'refused', answer: 'The person wants a CLI.' })
  expect(failedStatus(later, null, 3, 900).overviewFailure).toEqual({ at: 900, cause: 'no-answer', answer: null })
  expect(appliedStatus(failed, answer, 3, 1000).ledger.overview?.head?.title).toBe('Work offline')
  expect(appliedStatus(failed, answer, 3, 1000).overviewFailure).toEqual(failed.overviewFailure)
  expect(appliedStatus(failed, answer, 3, 1000, null, true).overviewFailure).toBeNull()
  expect(appliedStatus(emptySession(), answer, 3, 1000).ledger.overview).toBeNull()
  expect(failedStatus(emptySession(), null, 3, 900).overviewFailure).toBeNull()
  expect(cleared(failed).overviewFailure).toBeNull()
})

test('a Status answer clears a saved failure when the conversation cannot be read, since no catch-up will', async () => {
  let isFirstStatus = true
  const { host } = fakeHost(async (_prompt, system) => {
    if (system !== STATUS_SYSTEM) return LEDGER_REPLY
    const isFirst = isFirstStatus
    isFirstStatus = false

    return isFirst ? null : 'HEAD: Work offline | Letting the app work without a connection'
  })
  const catchUp = async () => ({ kind: 'unreadable' as const })
  await host.update(s => finishTurn(s, 'Which runtime?'))
  await runUpdates(host)
  expect((await host.read()).overviewFailure?.cause).toBe('no-answer')
  await host.update(s => finishTurn(s, 'Python, then.'))
  await runUpdates({ ...host, catchUp })
  const after = await host.read()

  expect(after.ledger.overview?.head?.title).toBe('Work offline')
  expect(after.overviewFailure).toBeNull()
})

test('an applied Status answer records when its call read the Status, and a failed one leaves that time', () => {
  const later = withStatus({ ...emptySession(), presence: { ...emptySession().presence, turnsApplied: 5 } })

  expect(appliedStatus(later, answer, 3, 1000, null, false, 900).ledger.overview?.lastCallReadAt).toBe(900)
  expect(failedStatus(later, null, 3, 1000).ledger.overview?.lastCallReadAt).toBeNull()
})

test('a failed Status call makes the next reply catch up over the conversation once, and that catch-up clears the failure', async () => {
  const catchUps: string[] = []
  const { host } = fakeHost(async (_prompt, system) => (system === STATUS_SYSTEM ? null : LEDGER_REPLY))
  const statusAnswer = 'HEAD: Work offline | Letting the app work without a connection'
  const catchUp = async () => {
    catchUps.push('catch-up')
    const ask = async () => statusAnswer
    return {
      kind: 'reply' as const,
      text: LEDGER_REPLY,
      source: 'Person: go',
      conversation: 'Person: go',
      statusCall: { exchange: { kind: 'catch-up' as const, conversation: 'Person: go' }, ask },
      heard: null,
    }
  }
  await host.update(s => finishTurn(s, 'Which runtime?'))
  await runUpdates(host)
  expect((await host.read()).overviewFailure?.cause).toBe('no-answer')
  await runUpdates({ ...host, catchUp })
  expect(catchUps).toHaveLength(0)

  await host.update(s => finishTurn(s, 'Python, then.'))
  await runUpdates({ ...host, catchUp })
  const after = await host.read()
  expect(catchUps).toHaveLength(1)
  expect(after.overviewFailure).toBeNull()
  expect(after.ledger.overview?.head?.title).toBe('Work offline')
})

test('a Status call that keeps failing catches up at the next reply, then waits two replies before the next catch-up', async () => {
  const catchUps: number[] = []
  const { host } = fakeHost(async (_prompt, system) => (system === STATUS_SYSTEM ? null : LEDGER_REPLY))
  const catchUp = async (s: Session) => {
    catchUps.push(s.presence.turnsStarted)
    return {
      kind: 'reply' as const,
      text: LEDGER_REPLY,
      source: 'Person: go',
      conversation: 'Person: go',
      statusCall: { exchange: { kind: 'catch-up' as const, conversation: 'Person: go' }, ask: async () => null },
      heard: null,
    }
  }
  for (const reply of ['Which runtime?', 'Python, then.', 'Done.', 'Shipped.', 'Anything else?']) {
    await host.update(s => finishTurn(s, reply))
    await runUpdates({ ...host, catchUp })
  }
  expect(catchUps).toEqual([2, 4])
  expect((await host.read()).overviewFailure).toMatchObject({ catchUpsFailed: 2, catchUpTurn: 4 })
})

test('a Status answer or failure made for fewer applied turns than the last write is dropped', () => {
  const later = { ...emptySession(), presence: { ...emptySession().presence, turnsApplied: 5 } }
  const newer = appliedStatus(later, answer, 4, 1000)

  expect(appliedStatus(newer, parseStatus('HEAD: Older | An older answer')!, 3, 1100)).toBe(newer)
  expect(failedStatus(newer, null, 3, 1100)).toBe(newer)
  expect(failedStatus(newer, null, 4, 1100).overviewFailure?.cause).toBe('no-answer')
})

test('a session whose only record is a Status has a ledger, is not unseen, is copied by a fork and is cleared', () => {
  const parent = withStatus(emptySession())
  const onlyChildren = withChild(
    null,
    { ref: 't1', kind: 'subagent', name: 'Review', startedAt: 1, endedAt: null, lastActivityAt: 1 },
    1,
  )

  expect(hasLedger(emptySession())).toBe(false)
  expect(isUnseen(emptySession())).toBe(true)
  expect(hasLedger(parent)).toBe(true)
  expect(isUnseen(parent)).toBe(false)
  expect(hasLedger({ ...emptySession(), ledger: { ...EMPTY, overview: onlyChildren } })).toBe(false)
  expect(forkedFrom(emptySession(), parent).ledger.overview).toEqual(parent.ledger.overview)
  expect(cleared(parent).ledger.overview).toBeNull()
})

test('the Status page is empty for a new session, and while its first turn runs, until the Status has a head', () => {
  const view = (s: Session) => sessionView(s, 10_000, 1000, NO_HOLDS).statusPage
  const idle = emptySession()

  expect(view(idle).isEmpty).toBe(true)
  expect(view(turnStarted(idle, 9_000)).isEmpty).toBe(true)
  expect(view(withStatus(turnStarted(idle, 9_000))).isEmpty).toBe(false)
  expect(view(withStatus(idle)).head?.title).toBe('Work offline')
  expect(view(idle).syncText).toBeNull()
})

test('a running turn claims a Status call once the wait has passed since it started and since the last call, claims it once, and an idle session never does', () => {
  const started = turnStarted(emptySession(), 0)
  const claimed = claimedStatusRefresh(started, STATUS_REFRESH_MS)
  const calledLater = { ...started, lastOverviewCallAt: 5 * 60_000 }

  expect(claimedStatusRefresh(started, STATUS_REFRESH_MS - 1)).toBe(started)
  expect(claimed.lastOverviewCallAt).toBe(STATUS_REFRESH_MS)
  expect(claimedStatusRefresh(claimed, STATUS_REFRESH_MS + 1)).toBe(claimed)
  expect(claimedStatusRefresh(calledLater, STATUS_REFRESH_MS)).toBe(calledLater)
  expect(claimedStatusRefresh(turnEnded(started, 1), 2 * STATUS_REFRESH_MS).lastOverviewCallAt).toBeNull()
})

test('a claimed Status call reads the running turn’s work with no reply and writes its answer, and a turn that ended first is left to the call after its reply', async () => {
  const prompts: string[] = []
  const { host } = fakeHost(async prompt => {
    prompts.push(prompt)
    return 'HEAD: Work offline | Letting the app work without a connection\nNEW: working | Offline mode | queue built\nGOAL: -'
  })
  await host.update(s =>
    noteActivity(notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state, 'edited sync.ts'),
  )
  await refreshStatus(host)
  const written = await host.read()

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toContain('<activity>\nedited sync.ts\n</activity>')
  expect(prompts[0]).not.toContain('<reply>')
  expect(written.ledger.overview?.head?.title).toBe('Work offline')
  expect(written.lastOverviewCallAt).not.toBeNull()
  await host.update(s => turnEnded(s, 1))
  await refreshStatus(host)
  expect(prompts).toHaveLength(1)
})

test('a running turn that passes forty activity lines still shows its latest work to the Status call, and a repeated line moves to the end', async () => {
  const prompts: string[] = []
  const { host } = fakeHost(async prompt => {
    prompts.push(prompt)
    return 'NO CHANGE'
  })
  const lines = Array.from({ length: 45 }, (_, i) => `edited file-${i}.ts`)
  await host.update(s => {
    let active = notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state
    for (const line of [...lines, lines[10]!]) active = noteActivity(active, line)
    return active
  })
  await refreshStatus(host)
  const activity = prompts[0]!.split('<activity>\n')[1]!.split('\n</activity>')[0]!.split('\n')

  expect(activity).toHaveLength(40)
  expect(activity.at(-1)).toBe('edited file-10.ts')
  expect(activity.at(-2)).toBe('edited file-44.ts')
  expect(activity).not.toContain('edited file-0.ts')
})

test('a Status call stamps its changes when the update applies them, and reports the time before it read the session as its read time', async () => {
  const { host } = fakeHost(async () => 'NEW: working | Offline mode | queue built')
  await host.update(s =>
    noteActivity(notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state, 'edited sync.ts'),
  )
  let beforeRead = 0
  let beforeUpdate = 0
  await refreshStatus({
    ...host,
    read: async () => {
      beforeRead = await host.now()
      return host.read()
    },
    update: async change => {
      beforeUpdate = await host.now()
      return host.update(change)
    },
  })
  const o = (await host.read()).ledger.overview

  expect(o?.lastCallReadAt).toBeLessThan(beforeRead)
  expect(o?.subjects[0]?.changedAt).toBeGreaterThan(beforeUpdate)
  expect((await host.read()).lastOverviewCallAt).toBeGreaterThan(beforeUpdate)
})

const writtenOnce = () => {
  const writes: { path: string; text: string }[] = []
  let wrote = () => {}
  const written = new Promise<void>(resolve => (wrote = resolve))
  const files = (fails: boolean): RecordFiles => ({
    write: async (path, text) => {
      writes.push({ path, text })
      wrote()
      if (fails) throw new Error('disk full')
    },
    list: async () => [],
    removeFiles: async () => {},
    removeFolder: async () => {},
  })

  return { writes, written, files }
}

test('a next build records a Status call in a file of its own: the exact prompt and system text, each answer, and the Status after', async () => {
  const statusPrompts: string[] = []
  const answers = [
    'The list gains a runtime subject.',
    'HEAD: Pick a runtime | Choosing between Node and Python\nNEW: working | Runtime choice | comparing two',
  ]
  const { host } = fakeHost(async (prompt, system) => {
    if (system !== STATUS_SYSTEM) return LEDGER_REPLY
    statusPrompts.push(prompt)
    return answers[statusPrompts.length - 1] ?? null
  })
  const { writes, written, files } = writtenOnce()
  await host.update(s => finishTurn(s, 'Which runtime?'))
  await runUpdates({
    ...host,
    records: { host: 'claude-code', folder: '/records', session: 'conv/1', files: files(false) },
  })
  await written
  const record = JSON.parse(writes[0]!.text) as StatusRecord

  expect(writes).toHaveLength(1)
  expect(writes[0]!.path).toBe(`/records/conv_1/${recordFileName(record.at, 'reply')}`)
  expect(writes[0]!.text).toBe(`${JSON.stringify(record)}\n`)
  expect(record).toMatchObject({
    version: STATUS_RECORD_VERSION,
    host: 'claude-code',
    session: 'conv/1',
    exchange: { kind: 'reply', exchange: { person: 'go', reply: 'Which runtime?' } },
    system: STATUS_SYSTEM,
    isParsed: true,
    isWritten: true,
    before: null,
  })
  expect(statusPrompts).toEqual([record.prompt, record.prompt])
  expect(statusCallPrompt(record.input, record.exchange)).toBe(record.prompt)
  expect(record.attempts.map(a => a.answer)).toEqual([
    'The list gains a runtime subject.',
    'HEAD: Pick a runtime | Choosing between Node and Python\nNEW: working | Runtime choice | comparing two',
  ])
  expect(record.input.asks.map(i => i.ask)).toEqual(['Use Node or Python?'])
  expect(record.after?.head?.title).toBe('Pick a runtime')
  expect((await host.read()).ledger.overview?.head?.title).toBe('Pick a runtime')
})

test('a failed Status call’s record holds the error the host reported, and a record that cannot be written leaves the update in place', async () => {
  const { host } = fakeHost(async (_prompt, system, _kind, report) => {
    if (system !== STATUS_SYSTEM) return LEDGER_REPLY
    report?.({ model: 'sonnet', error: 'api-error 529: overloaded' })
    return null
  })
  const { writes, written, files } = writtenOnce()
  await host.update(s =>
    noteActivity(notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state, 'edited sync.ts'),
  )
  await refreshStatus({ ...host, records: { host: 'omp', folder: '/records', session: 's1', files: files(true) } })
  await written
  const record = JSON.parse(writes[0]!.text) as StatusRecord

  expect(record).toMatchObject({
    exchange: { kind: 'mid-turn', turn: { person: 'go', trigger: null, activity: ['edited sync.ts'] } },
    isParsed: false,
    after: null,
  })
  expect(record.attempts.map(a => [a.model, a.answeredBy, a.answer, a.error])).toEqual([
    ['sonnet', null, null, 'api-error 529: overloaded'],
  ])
  expect(statusCallPrompt(record.input, record.exchange)).toBe(record.prompt)
  expect((await host.read()).overviewFailure?.cause).toBe('no-answer')
})

test('a session keeps the records of its newest 100 Status calls, and a session whose last call is 14 days old loses its records', async () => {
  const saved = new Map<string, string>()
  const removedFolders: string[] = []
  const under = (folder: string) => [...saved.keys()].filter(p => p.startsWith(`${folder}/`))
  const files: RecordFiles = {
    write: async (path, text) => void saved.set(path, text),
    list: async folder => [...new Set(under(folder).map(p => p.slice(folder.length + 1).split('/')[0]!))],
    removeFiles: async paths => paths.forEach(p => saved.delete(p)),
    removeFolder: async path => {
      if (under(path).length > 0) throw new Error('not empty')
      removedFolders.push(path)
    },
  }
  const folder = '/capped-records'
  const write = (session: string, at: number) =>
    writeStatusRecord(
      { host: 'codex', folder, session, files },
      {
        version: STATUS_RECORD_VERSION,
        host: 'codex',
        session,
        at,
        system: 's',
        prompt: 'p',
        input: { last: null, asks: [], tasks: [], now: at },
        exchange: { kind: 'catch-up', conversation: 'c' },
        attempts: [],
        isParsed: false,
        isWritten: true,
        before: null,
        after: null,
      },
    )
  const start = 1_000_000_000_000
  await write('ended', start)
  for (let n = 0; n <= RECORDS_PER_SESSION; n += 1) await write('long', start + 1000 + n)

  const long = under(`${folder}/long`).sort()
  expect(long).toHaveLength(RECORDS_PER_SESSION)
  expect(long[0]).toBe(`${folder}/long/${recordFileName(start + 1001, 'catch-up')}`)
  expect(under(`${folder}/ended`)).toHaveLength(1)

  await write('long', start + RECORDS_KEPT_MS + 60 * 60_000)
  expect(under(`${folder}/ended`)).toEqual([])
  expect(removedFolders).toEqual([`${folder}/ended`])
  expect(under(`${folder}/long`)).toHaveLength(RECORDS_PER_SESSION)
})

test('a failed Status call shows in the status line on the Status tab, in place of a failed update, and on no other tab', () => {
  const failed = failedStatus(
    { ...emptySession(), presence: { ...emptySession().presence, ledgerState: 'failed' } },
    null,
    0,
    900,
  )
  const v = sessionView(failed, 1000, 1000, NO_HOLDS)

  expect(v.statusPage).not.toBeNull()
  expect(footerError('overview', v.status, v.statusPage)).toBe(v.statusPage.syncText)
  expect(footerError('needsYou', v.status, v.statusPage)).toBe(v.status.error)
  expect(footerError('prs', v.status, v.statusPage)).toBeNull()
})

for (const duringRead of [false, true]) {
  test(`a catch-up waits for an active turn that began ${duringRead ? 'during' : 'before'} the conversation read`, async () => {
    const { host } = fakeHost(async () => LEDGER_REPLY)
    await host.update(s => {
      const behind = finishTurn(s, 'Which runtime?')
      return { ...behind, presence: { ...behind.presence, ledgerState: 'behind' as const } }
    })
    const start = () => host.update(s => turnStarted(notePrompt(CLAUDE_CODE, s, 'next', false, null).state, 10))
    if (!duringRead) await start()
    let interrupt = duringRead
    const run = () =>
      runUpdates({
        ...host,
        catchUp: async (s, canAsk) => {
          if (interrupt) {
            interrupt = false
            await start()
          }
          return askOverConversation(host, CLAUDE_CODE, s, '', 'Person: next', canAsk)
        },
      })
    await run()
    const paused = await host.read()
    expect(paused.presence).toMatchObject({ isTurnRunning: true, ledgerState: 'behind', isUpdating: false })
    expect(paused.ledger.items).toEqual([])
    expect(paused.pending).toHaveLength(1)
    await host.update(s => turnEnded(s, 20))
    await run()
    const ended = await host.read()
    expect(ended.ledger.items.map(item => item.ask)).toEqual(['Use Node or Python?'])
    expect(ended.pending).toEqual([])
    expect(ended.presence.ledgerState).toBe('current')
  })
}
