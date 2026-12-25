import { expect, test } from 'bun:test'

import { withSignInStop } from '../../core/domain/stops'
import { dialogTitle } from '../../core/view/dialog-row'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import { applyTurnEvent, withClock, withTerminalStatus } from '../src/session'
import { emptyAgyState } from '../src/state'
import { readTerminalStatus, SIGN_IN_SETTLE_MS, STOP_GRACE_MS } from '../src/terminal-status'
import { payloadsOf } from './replay'

const AGY_PID = 19310
const [, preInvocation, stop] = payloadsOf('hooks-spike.json')
const prompt = (text: string) => ({ ...preInvocation, invocationNum: 0, lastUserInput: text })
const stopped = (fullyIdle: boolean, error = '') => ({ ...stop, fullyIdle, error })
const command = {
  ...preInvocation,
  hookEventName: 'PostToolUse',
  toolCall: { id: 'call_7', name: 'run_command', args: { CommandLine: 'sleep 20' } },
  result: 'exit 0',
  error: '',
}

type Step = {
  at: number
  hook?: Record<string, unknown>
  status?: Record<string, unknown> | string
  changedAt?: number
  foregroundPid?: number | null
  tick?: boolean
}

function play(steps: Step[]) {
  let tracker = NO_TRACKER
  let s = emptyAgyState('root')
  const events: string[] = []
  const after: { at: number; isRunning: boolean; exchanges: number; isCutOff: boolean }[] = []
  for (const step of steps) {
    if (step.hook) {
      const parsed = parseHook(JSON.stringify(step.hook))
      if (parsed.kind === 'unreadable') throw new Error(parsed.why)
      const r = turnEvents(tracker, parsed, s.presence.isTurnRunning)
      tracker = r.tracker
      for (const e of r.events) {
        events.push(e.kind)
        s = applyTurnEvent(s, e, { now: step.at, isOpen: false, reply: 'Done.' }).state
      }
    }
    if (step.status !== undefined) {
      const raw =
        typeof step.status === 'string'
          ? { app: 'antigravity', state: step.status }
          : { app: 'antigravity', ...step.status }
      const status = { reading: readTerminalStatus(raw), changedAt: step.changedAt ?? step.at }
      const pid = step.foregroundPid === undefined ? AGY_PID : step.foregroundPid
      s = withTerminalStatus(s, status, { now: step.at, agyPid: AGY_PID, foregroundPid: pid })
    }
    if (step.tick) s = withClock(s, step.at)
    after.push({
      at: step.at,
      isRunning: s.presence.isTurnRunning,
      exchanges: s.pending.length,
      isCutOff: s.turn.cutOff !== undefined,
    })
  }

  return { s, events, after, at: (t: number) => after.filter(a => a.at === t).at(-1) }
}

test('a Stop that lands after done ends the turn once, with its reply', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 1100, status: 'working' },
    { at: 5000, status: 'done' },
    { at: 5800, hook: stopped(true) },
    { at: 6000, status: 'done', changedAt: 5000 },
    { at: 30_000, tick: true },
  ])
  expect(r.at(5000)).toEqual({ at: 5000, isRunning: true, exchanges: 0, isCutOff: false })
  expect(r.after.at(-1)).toEqual({ at: 30_000, isRunning: false, exchanges: 1, isCutOff: false })
  expect(r.events.filter(e => e === 'turn-end')).toEqual(['turn-end'])
})

test('an overdue error status cuts off the turn with an api-error stop, and a late Stop applies its reply and marks behind', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 5000, status: { state: 'error', msg: 'Model error' } },
    { at: 5000 + STOP_GRACE_MS - 1, tick: true },
    { at: 5000 + STOP_GRACE_MS, tick: true },
  ])
  expect(r.at(5000 + STOP_GRACE_MS - 1)?.isRunning).toBe(true)
  expect(r.at(5000 + STOP_GRACE_MS)).toEqual({ at: 20_000, isRunning: false, exchanges: 0, isCutOff: true })
  expect(r.s.stop).toEqual({
    kind: 'api-error',
    apiError: { cause: 'other', text: 'Model error' },
    detail: 'Model error',
    resets: null,
    at: 20_000,
  })

  const late = applyTurnEvent(
    r.s,
    { kind: 'turn-end', session: 'root', terminationReason: 'ERROR', error: 'Service unavailable' },
    { now: 21_000, isOpen: false, reply: 'Partial output.' },
  )
  expect(late.state.pending).toHaveLength(1)
  expect(late.state.pending[0]?.ex.reply).toBe('Partial output.')
  expect(late.state.presence.ledgerState).toBe('behind')
  expect(late.state.stop?.detail).toBe('Service unavailable')
  expect(late.update).toBe('exchange')
})

test('idle, done, or error arriving after working before PreInvocation still reconciles at turn-start on Herdr time', () => {
  const escBeforeHook = play([
    { at: 1000, status: 'working', changedAt: 1000 },
    { at: 1020, status: 'idle', changedAt: 1020 },
    { at: 1050, hook: prompt('Fast Esc') },
  ])
  expect(escBeforeHook.at(1050)).toEqual({ at: 1050, isRunning: false, exchanges: 0, isCutOff: true })

  const errorBeforeHook = play([
    { at: 1000, status: 'working', changedAt: 1000 },
    { at: 1020, status: { state: 'error', msg: 'Model error' }, changedAt: 1020 },
    { at: 1050, hook: prompt('Fast failure') },
    { at: 1020 + STOP_GRACE_MS, tick: true },
  ])
  expect(errorBeforeHook.at(1050)?.isRunning).toBe(true)
  expect(errorBeforeHook.at(1020 + STOP_GRACE_MS)?.isRunning).toBe(false)
  expect(errorBeforeHook.s.stop?.detail).toBe('Model error')

  const trailingDoneIgnoredOnNextTurn = play([
    { at: 1000, hook: prompt('Turn 1') },
    { at: 1010, status: 'working', changedAt: 1010 },
    { at: 4900, hook: stopped(true) },
    { at: 5000, status: 'done', changedAt: 5000 },
    { at: 6000, hook: prompt('Turn 2') },
    { at: 25_000, tick: true },
  ])
  expect(trailingDoneIgnoredOnNextTurn.at(6000)?.isRunning).toBe(true)
  expect(trailingDoneIgnoredOnNextTurn.at(25_000)?.isRunning).toBe(true)
})

test('idle ends the turn at once, as after Esc or a denied permission, and the next prompt starts one turn', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 3000, status: 'idle' },
    { at: 4000, hook: prompt('Use Python instead') },
  ])
  expect(r.at(3000)).toEqual({ at: 3000, isRunning: false, exchanges: 0, isCutOff: true })
  expect(r.events).toEqual(['started', 'prompt', 'turn-start', 'prompt', 'turn-start'])
  expect(r.after.at(-1)).toEqual({ at: 4000, isRunning: true, exchanges: 0, isCutOff: false })
})

test('a status from before the turn started, or from another foreground pid, never ends it or sets dialogs', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 1100, status: 'idle', foregroundPid: null },
    { at: 1200, status: 'done', changedAt: 900 },
    { at: 3000, status: { state: 'blocked', kind: 'permission', msg: 'Approve Bash' }, foregroundPid: 20444 },
    { at: 3500, status: 'idle', foregroundPid: 20444 },
    { at: 30_000, tick: true },
  ])
  expect(r.after.map(a => a.isRunning)).toEqual([true, true, true, true, true, true])
  expect(r.s.openDialog).toBeNull()
})

test('when hc get omits the foreground pid, the last known agy pid stands, and Herdr working time beats cold-hook clock skew', () => {
  const r = play([
    { at: 1000, status: 'working', changedAt: 1000, foregroundPid: AGY_PID },
    { at: 1050, hook: prompt('Cancel quickly') },
    { at: 1060, status: 'idle', changedAt: 1020, foregroundPid: null },
  ])
  expect(r.at(1060)).toEqual({ at: 1060, isRunning: false, exchanges: 0, isCutOff: true })
})

test('a paused turn cut off on the server continues without re-typing or duplicating the prompt when PreInvocation repeats it', () => {
  const r = play([
    { at: 1000, hook: prompt('Retry me') },
    { at: 1100, status: 'working' },
    { at: 2000, hook: stopped(false) },
    { at: 3000, status: 'idle' },
    { at: 4000, hook: prompt('Retry me') },
    { at: 5000, hook: stopped(true) },
  ])
  expect(r.at(3000)?.isRunning).toBe(false)
  expect(r.at(4000)?.isRunning).toBe(true)
  expect(r.s.presence.lastTypedMessageAt).toBe(1000)
  expect(r.s.pending[0]?.ex.person).toBe('Retry me')
  expect(r.at(5000)).toEqual({ at: 5000, isRunning: false, exchanges: 1, isCutOff: false })
})

test('permission dialogs drop leading Approve so dialogTitle renders Allow once, and sign-in settles and clears without touching model sign-in stops', () => {
  const perm = play([
    { at: 1000, status: { state: 'blocked', kind: 'permission', msg: 'Approve McpTool: inbox_inbox/record' } },
  ])
  expect(perm.s.openDialog).toEqual({ kind: 'permission', text: 'McpTool: inbox_inbox/record', since: 1000 })
  expect(dialogTitle({ kind: 'permission', text: perm.s.openDialog?.text ?? '' })).toBe(
    'Allow McpTool: inbox_inbox/record?',
  )

  const cleared = withTerminalStatus(
    perm.s,
    { reading: { state: 'working' }, changedAt: 1100 },
    { now: 1100, agyPid: AGY_PID, foregroundPid: AGY_PID },
  )
  expect(cleared.openDialog).toBeNull()

  const auth = play([
    { at: 1000, status: { state: 'blocked', kind: 'auth', msg: 'Sign in required' } },
    { at: 1000 + SIGN_IN_SETTLE_MS - 1, tick: true },
  ])
  expect(auth.s.openDialog).toBeNull()
  expect(auth.s.stop).toBeNull()

  const settled = withClock(auth.s, 1000 + SIGN_IN_SETTLE_MS)
  expect(settled.stop?.kind).toBe('sign-in')

  const signedIn = withTerminalStatus(
    settled,
    { reading: { state: 'idle' }, changedAt: 5000 },
    { now: 5000, agyPid: AGY_PID, foregroundPid: AGY_PID },
  )
  expect(signedIn.stop).toBeNull()
  expect(signedIn.signInSince).toBeNull()

  const modelAuth = withSignInStop(emptyAgyState('root'), true, 2000)
  const stillModelAuth = withTerminalStatus(
    modelAuth,
    { reading: { state: 'idle' }, changedAt: 3000 },
    { now: 3000, agyPid: AGY_PID, foregroundPid: AGY_PID },
  )
  expect(stillModelAuth.stop?.kind).toBe('sign-in')
})

test('a background command: Stop with a subagent running, its tool call after, then the continuation and the last Stop', () => {
  const steps: Step[] = [
    { at: 1000, hook: prompt('Run the slow build') },
    { at: 1100, status: 'working' },
    { at: 3000, hook: stopped(false) },
    { at: 25_000, hook: command, tick: true },
    { at: 25_100, hook: prompt('Run the slow build') },
    { at: 26_000, status: 'done' },
    { at: 26_500, hook: stopped(true) },
  ]
  const r = play(steps)
  const upToCommand = play(steps.slice(0, 4))
  expect(r.events).toEqual(['started', 'prompt', 'turn-start', 'turn-paused', 'tool', 'turn-end'])
  expect(r.at(25_000)?.isRunning).toBe(true)
  expect(upToCommand.s.turn.activity).toContain('ran: sleep 20')
  expect(r.after.at(-1)).toEqual({ at: 26_500, isRunning: false, exchanges: 1, isCutOff: false })
})

test('idle after a shown reply, as /clear gives, marks the conversation unknown until a hook, unlike Esc on a new turn or a stale idle', () => {
  const replied: Step[] = [
    { at: 1000, hook: prompt('first') },
    { at: 1010, status: 'working' },
    { at: 1100, status: 'done' },
    { at: 1110, hook: stopped(true) },
  ]
  expect(play([...replied, { at: 1200, status: 'idle' }]).s.conversationUnknownSince).toBe(1200)
  expect(
    play([...replied, { at: 1200, status: 'idle' }, { at: 1300, hook: prompt('second') }]).s.conversationUnknownSince,
  ).toBeNull()
  expect(
    play([...replied, { at: 1200, hook: prompt('second') }, { at: 1250, status: 'idle' }]).s.conversationUnknownSince,
  ).toBeNull()
  expect(play([...replied, { at: 1200, status: 'idle', changedAt: 1050 }]).s.conversationUnknownSince).toBeNull()
})

test('late PostToolUse and PreInvocation above 0 after Esc or a normal Stop leave the turn ended', () => {
  const followUp = { ...preInvocation, invocationNum: 1, lastUserInput: 'first' }
  const afterEsc = play([
    { at: 1000, hook: prompt('first') },
    { at: 1010, status: 'working' },
    { at: 1100, status: 'idle' },
    { at: 1200, hook: command },
    { at: 1300, hook: followUp },
  ])
  expect(afterEsc.at(1100)?.isRunning).toBe(false)
  expect(afterEsc.at(1200)?.isRunning).toBe(false)
  expect(afterEsc.at(1300)?.isRunning).toBe(false)

  const afterStop = play([
    { at: 1000, hook: prompt('first') },
    { at: 1010, status: 'working' },
    { at: 1100, hook: stopped(true) },
    { at: 1200, hook: command },
    { at: 1300, hook: followUp },
  ])
  expect(afterStop.at(1100)?.isRunning).toBe(false)
  expect(afterStop.at(1200)?.isRunning).toBe(false)
  expect(afterStop.at(1300)?.isRunning).toBe(false)
})
