import { expect, test } from 'bun:test'

import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import { applyTurnEvent, withStopOverdue, withTerminalStatus } from '../src/session'
import { emptyAgyState } from '../src/state'
import { readTerminalStatus, STOP_GRACE_MS } from '../src/terminal-status'
import { payloadsOf } from './replay'

const AGY_PID = 19310
const [, preInvocation, stop] = payloadsOf('hooks-spike.json')
const prompt = (text: string) => ({ ...preInvocation, invocationNum: 0, lastUserInput: text })
const stopped = (fullyIdle: boolean) => ({ ...stop, fullyIdle })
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
  status?: string
  changedAt?: number
  foregroundPid?: number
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
      const r = turnEvents(tracker, parsed)
      tracker = r.tracker
      for (const e of r.events) {
        events.push(e.kind)
        s = applyTurnEvent(s, e, { now: step.at, isOpen: false, reply: 'Done.' }).state
      }
    }
    if (step.status) {
      const status = {
        reading: readTerminalStatus({ app: 'antigravity', state: step.status }),
        changedAt: step.changedAt ?? step.at,
      }
      s = withTerminalStatus(s, status, { now: step.at, agyPid: AGY_PID, foregroundPid: step.foregroundPid ?? AGY_PID })
    }
    if (step.tick) s = withStopOverdue(s, step.at)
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

test('a turn the terminal shows failed with no Stop is cut off after the grace window, and a late Stop changes nothing', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 5000, status: 'error' },
    { at: 5000 + STOP_GRACE_MS - 1, tick: true },
    { at: 5000 + STOP_GRACE_MS, tick: true },
    { at: 21_000, hook: stopped(true) },
  ])
  expect(r.at(5000 + STOP_GRACE_MS - 1)?.isRunning).toBe(true)
  expect(r.at(5000 + STOP_GRACE_MS)).toEqual({ at: 20_000, isRunning: false, exchanges: 0, isCutOff: true })
  expect(r.after.at(-1)).toEqual({ at: 21_000, isRunning: false, exchanges: 0, isCutOff: true })
})

test('idle ends the turn at once, as after Esc or a denied permission, and the next prompt starts one turn', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 3000, status: 'idle' },
    { at: 4000, hook: prompt('Use Python instead') },
  ])
  expect(r.at(3000)).toEqual({ at: 3000, isRunning: false, exchanges: 0, isCutOff: true })
  expect(r.events).toEqual(['resumed', 'prompt', 'turn-start', 'turn-cut-off', 'prompt', 'turn-start'])
  expect(r.after.at(-1)).toEqual({ at: 4000, isRunning: true, exchanges: 0, isCutOff: false })
})

test('a status from before the turn started, or from a second agy in the foreground, never ends it', () => {
  const r = play([
    { at: 1000, hook: prompt('Add a greeting CLI') },
    { at: 1200, status: 'done', changedAt: 900 },
    { at: 3000, status: 'idle', foregroundPid: 20444 },
    { at: 30_000, tick: true },
  ])
  expect(r.after.map(a => a.isRunning)).toEqual([true, true, true, true])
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
  expect(r.events).toEqual(['resumed', 'prompt', 'turn-start', 'turn-paused', 'tool', 'turn-end'])
  expect(r.at(25_000)?.isRunning).toBe(true)
  expect(upToCommand.s.turn.activity).toContain('ran: sleep 20')
  expect(r.after.at(-1)).toEqual({ at: 26_500, isRunning: false, exchanges: 1, isCutOff: false })
})

test('a prompt no press sent is a message the person typed', () => {
  const r = play([{ at: 1000, hook: prompt('Add a greeting CLI') }])
  expect(r.s.presence.lastTypedMessageAt).toBe(1000)
})
