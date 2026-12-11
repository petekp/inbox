import { expect, test } from 'bun:test'

import {
  readHcGet,
  readStatusEvent,
  readTerminalStatus,
  shownDialog,
  SIGN_IN_SETTLE_MS,
  turnEndSign,
} from '../src/terminal-status'
import type { TerminalStatus } from '../src/terminal-status'
import { fixture } from './replay'

type Reading = { label: string; status: unknown; status_ms: number }
type Timed = { t: number; status: Record<string, unknown> }

const readings = fixture<{ readings: Reading[] }>('herdr-replay.json').readings
const timeline = fixture<{ timelines: Timed[] }>('status-timelines.json').timelines
const firstSession = timeline.slice(
  0,
  timeline.findIndex((x, i) => i > 0 && x.t < (timeline[i - 1]?.t ?? 0)),
)
const secondSession = timeline.slice(firstSession.length)

const statusAt = (x: Timed): TerminalStatus => ({
  reading: readTerminalStatus({ app: 'antigravity', ...x.status }),
  changedAt: Math.round(x.t * 1000),
})

const AGY = { agyPid: 19310, foregroundPid: 19310 }
const signOf = (x: Timed, startedAt: number) =>
  turnEndSign({ isTurnRunning: true, turnStartedAt: startedAt }, statusAt(x), AGY)
const endSeen = (session: Timed[], startedAt: number) => {
  const end = session.find(x => signOf(x, startedAt) === 'end-now' || signOf(x, startedAt) === 'await-stop')
  return end ? { t: end.t, sign: signOf(end, startedAt) } : null
}

test('each status agy reports reads as its state, error message, and dialog', () => {
  expect(Object.fromEntries(readings.map(r => [r.label, readTerminalStatus(r.status)]))).toEqual({
    idle: { state: 'idle' },
    working: { state: 'working' },
    'working-msg': { state: 'working' },
    perm: { state: 'blocked', dialog: { kind: 'permission', text: 'Approve McpTool: inbox_inbox/record' } },
    question: { state: 'blocked', dialog: { kind: 'question', text: 'Do you prefer red or blue?' } },
    auth: { state: 'blocked', dialog: { kind: 'auth', text: 'Sign in required' } },
    done: { state: 'done' },
    error: { state: 'error', msg: 'Model error' },
    idle2: { state: 'idle' },
  })
  expect(readTerminalStatus({ app: 'antigravity', state: 'error' })).toEqual({ state: 'error', msg: '' })
  expect(readTerminalStatus({ app: 'claude', state: 'idle' })).toEqual({ state: 'other-program' })
  expect(readTerminalStatus(null)).toEqual({ state: 'other-program' })
})

test('a state or dialog kind this build does not know reads unreadable with the raw status', () => {
  const unknownKind = { app: 'antigravity', state: 'blocked', kind: 'billing', msg: 'Top up' }
  const unknownState = { app: 'antigravity', state: 'paused' }
  expect(readTerminalStatus(unknownKind)).toEqual({ state: 'unreadable', raw: unknownKind })
  expect(readTerminalStatus(unknownState)).toEqual({ state: 'unreadable', raw: unknownState })
  expect(readTerminalStatus('working')).toEqual({ state: 'unreadable', raw: 'working' })
})

test('hc get --json gives the status, when it changed and the foreground pid', () => {
  const [, working] = readings
  expect(readHcGet(JSON.stringify({ ...working, foreground: { pid: 19310, argv: ['agy'] } }))).toEqual({
    status: { reading: { state: 'working' }, changedAt: 1796957333837 },
    foregroundPid: 19310,
  })
  expect(readHcGet('not json')).toEqual({
    status: { reading: { state: 'unreadable', raw: 'not json' }, changedAt: null },
    foregroundPid: null,
  })
})

test('a turn Esc ended with no Stop ends when the terminal reads idle', () => {
  expect(endSeen(firstSession, 257_070)).toEqual({ t: 260.13, sign: 'end-now' })
})

test('a finished turn waits for its Stop at done, and a permission dialog inside it does not end it', () => {
  expect(endSeen(firstSession, 339_510)).toEqual({ t: 359.51, sign: 'await-stop' })
})

test("a status while another program holds the terminal foreground is not this agy's", () => {
  const idle = firstSession.find(x => x.t === 260.13)
  if (!idle) throw new Error('the first session has no idle at 260.13')
  const running = { isTurnRunning: true, turnStartedAt: 257_070 }
  expect(turnEndSign(running, statusAt(idle), { agyPid: 19310, foregroundPid: 20444 })).toBe('none')
  expect(turnEndSign(running, statusAt(idle), { agyPid: 19310, foregroundPid: null })).toBe('none')
})

test('a done left from the turn before never ends a turn that started after it', () => {
  expect(
    endSeen(
      firstSession.filter(x => x.t <= 162.38),
      162_400,
    ),
  ).toBeNull()
})

test('a sign-in dialog shows only once it has lasted, as at launch it clears within a second', () => {
  const [launchAuth, launchIdle] = secondSession
  if (!launchAuth || !launchIdle) throw new Error('the second session has no launch statuses')
  const auth = statusAt(launchAuth)
  const before = Math.round(launchIdle.t * 1000)
  expect(shownDialog(auth, before)).toBeNull()
  expect(shownDialog(auth, (auth.changedAt ?? 0) + SIGN_IN_SETTLE_MS)).toEqual({
    kind: 'auth',
    text: 'Sign in required',
  })
  const question = firstSession.find(x => x.status.kind === 'question')
  if (!question) throw new Error('the first session has no question dialog')
  expect(shownDialog(statusAt(question), Math.round(question.t * 1000))?.kind).toBe('question')
})

test('hc events --json gives the own terminal status changes and skips the rest', () => {
  const change = (terminal: string, status: unknown) =>
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'event',
      params: {
        type: 'status',
        terminal,
        seq: 34367,
        data: { status, status_ms: 1796957970570, reported: true, records: {} },
      },
    })
  expect(readStatusEvent(change('t31', { app: 'antigravity', state: 'working' }), 't31')).toEqual({
    reading: { state: 'working' },
    changedAt: 1796957970570,
  })
  expect(readStatusEvent(change('t32', { app: 'antigravity', state: 'working' }), 't31')).toBeNull()
  expect(
    readStatusEvent(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'snapshot' } }), 't31'),
  ).toBeNull()
  expect(readStatusEvent('', 't31')).toBeNull()
})
