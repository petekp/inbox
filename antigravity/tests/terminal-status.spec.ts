import { expect, test } from 'bun:test'

import {
  isTurnOverOnTerminal,
  readHcGet,
  readStatusEvent,
  readTerminalStatus,
  shownDialog,
  SIGN_IN_SETTLE_MS,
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

/** The first status after `startedAt` that shows the turn over, as seconds into the session. */
const endSeen = (session: Timed[], startedAt: number) =>
  session.find(x => isTurnOverOnTerminal({ isTurnRunning: true, turnStartedAt: startedAt }, statusAt(x)))?.t ?? null

test('each status agy reports reads as a turn state and an open dialog', () => {
  expect(Object.fromEntries(readings.map(r => [r.label, readTerminalStatus(r.status)]))).toEqual({
    idle: { turn: 'ended', dialog: null },
    working: { turn: 'running', dialog: null },
    'working-msg': { turn: 'running', dialog: null },
    perm: { turn: 'unknown', dialog: { kind: 'permission', text: 'Approve McpTool: inbox_inbox/record' } },
    question: { turn: 'unknown', dialog: { kind: 'question', text: 'Do you prefer red or blue?' } },
    auth: { turn: 'unknown', dialog: { kind: 'auth', text: 'Sign in required' } },
    done: { turn: 'ended', dialog: null },
    error: { turn: 'ended', dialog: null },
    idle2: { turn: 'ended', dialog: null },
  })
  expect(readTerminalStatus({ app: 'claude', state: 'idle' })).toEqual({ turn: 'unknown', dialog: null })
  expect(readTerminalStatus({ app: 'antigravity', state: 'blocked', kind: 'new' })).toEqual({
    turn: 'unknown',
    dialog: { kind: 'other', text: '' },
  })
})

test('hc get --json gives the reading and when the status changed', () => {
  const [, working] = readings
  expect(readHcGet(JSON.stringify(working))).toEqual({
    reading: { turn: 'running', dialog: null },
    changedAt: 1796957333837,
  })
  expect(readHcGet('not json')).toEqual({ reading: { turn: 'unknown', dialog: null }, changedAt: null })
})

test('a turn Esc ended with no Stop ends when the terminal reads idle', () => {
  expect(endSeen(firstSession, 257_070)).toBe(260.13)
})

test('a finished turn ends at done, and a permission dialog inside it does not end it', () => {
  expect(endSeen(firstSession, 339_510)).toBe(359.51)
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
    reading: { turn: 'running', dialog: null },
    changedAt: 1796957970570,
  })
  expect(readStatusEvent(change('t32', { app: 'antigravity', state: 'working' }), 't31')).toBeNull()
  expect(
    readStatusEvent(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'snapshot' } }), 't31'),
  ).toBeNull()
  expect(readStatusEvent('', 't31')).toBeNull()
})
