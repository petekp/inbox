import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { failedStatus } from '../core/runtime/session-status'
import { runUpdates } from '../core/runtime/session-host'
import { endTurn, noteActivity, notePrompt, turnStarted } from '../core/runtime/session-turns'
import { sessionView } from '../core/view/session-view'
import { emptySession } from '../core/view/session-files'
import { isSignInAnswered, withSignInEnded } from '../core/runtime/call-record'
import { statusSync } from '../core/view/sync-state'
import { askAndWriteStatus, readForStatus, refreshStatus } from '../core/runtime/status-records'
import type { StatusCall } from '../core/runtime/status-records'
import { goalPressed } from '../core/domain/goal-press'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { NO_HOLDS } from '../core/view/timing'
import { footerError } from '../core/view/view'
import type { Exchange, Session } from '../types'
import type { StatusPage } from '../core/view/status-page'
import { gradeReplay } from '../evals/status-grade'
import { minutes, runReplay, type Replay } from '../evals/status-replay'
import { NO_FACTS, overview, subject } from '../evals/replays/builders'
import { scripted } from './status-evals-graded'
import { fakeHost } from './session-fake-host'

const MIN = 60_000
const FIRST =
  'HEAD: Work offline | Letting the app work without a connection\nNEW: working | Offline mode | queue built\nGOAL: -'
const MOVED = 'SET: s1 | working | queue and retry built\nGOAL: -'
const SET_GOAL = () => ({ kind: 'mark' as const, action: 'type', text: 'Set goal', at: 0 })
const EXCHANGE: Exchange = {
  person: 'go',
  trigger: null,
  activity: [],
  reply: 'Done.',
  turn: 0,
  press: null,
  screen: '',
  tasks: [],
}

function session(answers: string[]) {
  let clock = 0
  const { host } = fakeHost(async () => answers.shift() ?? 'NO CHANGE\nGOAL: -')
  const timed = { ...host, now: async () => (clock += 10 * MIN) }
  const line = async () => {
    const s = await host.read()
    const v = sessionView(s, clock, clock, NO_HOLDS)
    return footerError('overview', v.status, v.statusPage)
  }
  const reply = async (activity: string[]) => {
    const read = await readForStatus(timed)
    const { s } = read
    const exchange = { ...EXCHANGE, activity, turn: s.ledger.turn }
    const call: StatusCall = { exchange: { kind: 'reply', exchange }, ask: host.ask }
    await askAndWriteStatus(timed, read, call, [], s.presence.turnsApplied)
  }
  const call = (activity: string | null) => reply(activity === null ? [] : [activity])
  const midTurn = async (activity: string) => {
    await host.update(s => noteActivity(s, activity))
    await refreshStatus(timed)
  }
  const start = () => host.update(s => notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state)
  const typeGoal = (text: string) =>
    host.update(s => {
      const pressed = goalPressed(s.ledger, { action: 'type', id: 'goal', text }, SET_GOAL, clock)
      return 'ledger' in pressed ? { ...s, ledger: pressed.ledger } : s
    })

  return { host, call, line, start, midTurn, typeGoal }
}

test('the Status tab says the page is not updated once five calls after replies with agent work changed nothing, until one changes it', async () => {
  const { call, line } = session([FIRST])
  await call('edited sync.ts')
  for (let n = 1; n < 5; n += 1) await call(`edited file-${n}.ts`)
  expect(await line()).toBeNull()

  await call('edited file-5.ts')
  expect(await line()).toMatch(/^Not updated in \d+[mhd]$/)

  const { call: next, line: nextLine } = session([FIRST, ...Array(5).fill('NO CHANGE\nGOAL: -'), MOVED])
  for (let n = 0; n <= 5; n += 1) await next(`edited file-${n}.ts`)
  expect(await nextLine()).not.toBeNull()
  await next('edited retry.ts')
  expect(await nextLine()).toBeNull()
})

test('a replay shows the same stale warning as Inbox until the next visible change', async () => {
  const unchanged = 'NO CHANGE\nGOAL: -'
  const steps = [0, 10, 20, 30, 40, 45, 50, 60, 70, 80].map(at => ({
    at,
    label: `Check at minute ${at}`,
    call: { kind: 'reply' as const, person: 'go', activity: at === 45 ? [] : ['edited sync.ts'], reply: 'Done.' },
  }))
  const replay = {
    name: 'freshness',
    about: 'Offline mode',
    hasLedgerCalls: true,
    start: { ledger: {}, facts: NO_FACTS },
    steps,
  }
  const replies = steps.flatMap(({ at }) => ['NONE', at === 0 ? FIRST : at === 70 ? MOVED : unchanged])
  const results = await runReplay(replay, { agent: 'claude', ask: scripted(replies) })
  const { host } = fakeHost(async () => replies.shift() ?? null)
  const warnings = []
  for (const [i, { at, call }] of steps.entries()) {
    host.now = () => minutes(at)
    await host.update(s => {
      const started = notePrompt(host.names, s, call.person, false, null).state
      const active = noteActivity(started, call.activity[0] ?? null)
      return endTurn(host.names, active, call.reply, false, 1)
    })
    await runUpdates(host)
    const current = await host.read()
    const view = sessionView(current, minutes(at), 500)
    const line = footerError('overview', view.status, view.statusPage)
    const result = results[i]
    if (!result) throw new Error(`Missing replay step ${i}`)
    expect(result.page).toEqual(view.statusPage)
    expect(result.session.ledger).toEqual(current.ledger)
    if (line) {
      expect(result.text).toContain(line)
      warnings.push([at, line])
    } else expect(result.text).not.toContain('Not updated in')
  }
  expect(warnings).toEqual([
    [50, 'Not updated in 50m'],
    [60, 'Not updated in 1h'],
  ])
})

test('an update failure replaces the stale warning until catch-up, and the grader distinguishes the two', async () => {
  const start = overview({
    head: { title: 'Work offline', description: 'Building the queue' },
    subjects: [subject('s1', 'working', 'Offline mode', 'queue built', 0)],
    changedAt: minutes(0),
    quietCalls: 4,
  })
  const reply = { kind: 'reply' as const, person: 'go', activity: ['edited sync.ts'], reply: 'Done.' }
  const replay: Replay = {
    name: 'warning',
    about: 'Offline mode',
    hasLedgerCalls: false,
    start: { ledger: { overview: start }, facts: NO_FACTS },
    steps: [
      { label: 'Unchanged', at: 10, call: reply },
      { label: 'Failure', at: 20, call: reply },
      { label: 'Catch up', at: 30, call: { kind: 'catch-up', conversation: 'Agent: Done.' } },
    ],
  }
  const answers = ['NO CHANGE\nGOAL: -', null, 'NO CHANGE\nGOAL: -']
  const steps = await runReplay(replay, { agent: 'claude', ask: async () => ({ text: answers.shift() ?? null }) })
  const [quiet, failure, recovered] = steps
  if (!quiet || !failure || !recovered) throw new Error('Missing warning transition')
  expect(quiet.page.sync).toMatchObject({ why: 'quiet' })
  expect(failure.page.sync).toMatchObject({ why: 'failed' })
  expect(recovered.page.sync).toEqual(quiet.page.sync)
  expect(recovered.session.ledger.overview?.quietCalls).toBe(5)
  const failures = (page: StatusPage) =>
    gradeReplay(replay, [quiet, { ...failure, page }, recovered])[1]?.find(r => r.rule === 'failure-shown')?.failures
  expect(failures(failure.page)).toEqual([])
  expect(failures(quiet.page)).toHaveLength(1)
  expect(failures({ ...failure.page, syncText: quiet.page.syncText })).toHaveLength(1)
})

test('a call that read no agent work, or work during a turn, does not count toward the stale line', async () => {
  const { call, line, start, midTurn } = session([FIRST])
  for (let n = 0; n < 9; n += 1) await call(null)
  expect(await line()).toBeNull()

  await start()
  for (let n = 0; n < 9; n += 1) await midTurn(`edited file-${n}.ts`)
  expect(await line()).toBeNull()
})

test('a goal the person sets clears the stale line', async () => {
  const { call, line, typeGoal } = session([FIRST])
  for (let n = 0; n <= 5; n += 1) await call(`edited file-${n}.ts`)
  expect(await line()).not.toBeNull()

  await typeGoal('Offline mode in the beta')
  expect(await line()).toBeNull()
})

test('a failed Status call shows in place of the stale line, and no tab but Status shows it', async () => {
  const { host, call, line } = session([FIRST])
  for (let n = 0; n <= 5; n += 1) await call(`edited file-${n}.ts`)
  const stale = await line()
  const failed = (s: Session) => failedStatus(s, null, s.presence.turnsApplied, 0)
  const v = (s: Session) => sessionView(s, 0, 0, NO_HOLDS)
  const s = await host.read()

  expect(stale).not.toBeNull()
  expect(footerError('overview', v(failed(s)).status, v(failed(s)).statusPage)).toBe(v(failed(s)).statusPage.syncText)
  expect(footerError('needsYou', v(s).status, v(s).statusPage)).toBeNull()
})

test('a Status an earlier build saved has no time of its last change and no quiet calls', () => {
  const saved = { head: null, subjects: [], children: [] }

  expect(upgradeStatus(saved)).toMatchObject({ changedAt: null, quietCalls: 0 })
})

test('after a next-goal retry, the Status call saves the first answer with the retry’s added lines, and no failure when the retry fails, adds none or takes its lines back', async () => {
  const first =
    'HEAD: Work offline | Letting the app work without a connection\nNEW: working | Offline mode | queue built'
  const saved = async (retry: () => Promise<string>) => {
    const answers = [async () => first, retry]
    let calls = 0
    const { host } = fakeHost(async () => {
      calls += 1
      return (answers.shift() ?? (async () => 'NO CHANGE'))()
    })
    const read = await readForStatus(host)
    const call: StatusCall = { exchange: { kind: 'reply', exchange: EXCHANGE }, ask: host.ask }
    await askAndWriteStatus(host, read, call, [], read.s.presence.turnsApplied)
    const s = await host.read()

    return { calls, failure: s.callFailures.status.lastFailure, answer: s.lastAnswers.status }
  }
  const thrown = await saved(async () => {
    throw new Error('overloaded')
  })
  const prose = await saved(async () => 'I would suggest shipping offline mode next.')
  const next = 'GOAL: Offline mode shipped | working Offline mode; queued Release'
  const nextGoal = await saved(async () => `NEW: working | Store page | redone\n${next}`)
  const takenBack = await saved(async () => `${next}\nNO CHANGE`)

  for (const r of [thrown, prose, takenBack])
    expect(r).toMatchObject({ calls: 2, failure: null, answer: { isParsed: true, text: first } })
  expect(nextGoal).toMatchObject({
    calls: 2,
    failure: null,
    answer: { isParsed: true, text: `${first}\n${next}` },
  })
})

test('a Status call sent before a sign-in stop does not clear it, though its retry answers after the stop, and one sent after the stop does', async () => {
  let clock = 0
  const stopAt = 500
  const answers = [
    async () => {
      clock = 10
      return 'HEAD: Work offline | Letting the app work without a connection\nNEW: working | Offline mode | queue built'
    },
    async () => {
      clock = stopAt
      await host.update(s => ({
        ...s,
        stop: { kind: 'sign-in', apiError: null, detail: 'authentication_failed', resets: null, at: stopAt },
      }))
      clock = 1_000
      return 'NO CHANGE'
    },
  ]
  const { host: fake } = fakeHost(async () => (answers.shift() ?? (async () => 'NO CHANGE\nGOAL: -'))())
  const host = { ...fake, now: async () => clock }
  const statusCall = async () => {
    const read = await readForStatus(host)
    const call: StatusCall = { exchange: { kind: 'reply', exchange: EXCHANGE }, ask: host.ask }
    await askAndWriteStatus(host, read, call, [], read.s.presence.turnsApplied)
    return host.read()
  }

  const retried = await statusCall()
  expect(retried.lastAnswers.status).toMatchObject({ startedAt: 0, at: 1_000 })
  expect(isSignInAnswered(retried)).toBe(false)
  clock = 2_000
  expect(isSignInAnswered(await statusCall())).toBe(true)
})

test('a sign-in lets a later failed Status call show as failed', () => {
  const refusal = {
    at: 900,
    call: 'status' as const,
    reads: 'reply' as const,
    isRetry: false,
    cause: 'sign-in' as const,
    model: 'm',
    error: 'api-error 401: authentication_failed',
    answerChars: null,
    ms: 10,
    process: null,
  }
  const refused = {
    ...emptySession(),
    overviewFailure: { at: 900, cause: 'no-answer' as const, answer: null },
    callFailures: {
      ledger: { lastFailure: refusal, recoveredAt: null },
      status: { lastFailure: refusal, recoveredAt: null },
    },
  }
  expect(statusSync(refused)).not.toMatchObject({ why: 'failed' })
  const signedIn = withSignInEnded(refused, 2_000)
  expect(signedIn.callFailures.status.recoveredAt).toBe(2_000)
  expect(statusSync(signedIn)).toMatchObject({ is: 'stale', why: 'failed' })
})
