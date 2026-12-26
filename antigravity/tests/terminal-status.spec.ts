import { expect, test } from 'bun:test'

import {
  readAgyPrompt,
  readHcGet,
  readPrompt,
  readStatusEvent,
  readTerminalStatus,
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

const statusAt = (x: Timed): TerminalStatus => ({
  reading: readTerminalStatus({ app: 'antigravity', ...x.status }),
  changedAt: Math.round(x.t * 1000),
})

const signOf = (x: Timed, startedAt: number) =>
  turnEndSign({ isTurnRunning: true, turnStartedAt: startedAt }, statusAt(x))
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

test('the status of a plan that waits for approval is no dialog', () => {
  const status = { app: 'antigravity', state: 'blocked', kind: 'permission', msg: 'Approve plan' }
  expect(readTerminalStatus(status)).toEqual({ state: 'plan-review' })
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

test("a finished turn waits for its Stop at a waiting plan's status", () => {
  const status = { reading: { state: 'plan-review' as const }, changedAt: 2000 }
  expect(turnEndSign({ isTurnRunning: true, turnStartedAt: 1000 }, status)).toBe('await-stop')
})

test('a finished turn waits for its Stop at done, and a permission dialog inside it does not end it', () => {
  expect(endSeen(firstSession, 339_510)).toEqual({ t: 359.51, sign: 'await-stop' })
})

test('a done left from the turn before never ends a turn that started after it', () => {
  expect(
    endSeen(
      firstSession.filter(x => x.t <= 162.38),
      162_400,
    ),
  ).toBeNull()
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

const RULE_40 = '─'.repeat(40)
const screen = (lines: string[], complete = true) => JSON.stringify({ text: lines.join('\n'), complete, how: 'screen' })
const box = (text: string, below: string[] = ['? for shortcuts']) => [RULE_40, text, RULE_40, ...below]

test('the last prompt box decides: empty with its footer alone below, text in it is a draft', () => {
  expect(readPrompt(screen(box('>')))).toEqual({ is: 'empty' })
  for (const draft of ['> unsent', '> /clear', '> first line\n  >', '>\n  next', '>   ']) {
    expect(readPrompt(screen([...box('>'), ...box(draft)]))).toEqual({ is: 'draft' })
  }
  expect(readPrompt(screen([...box('>'), '> unsent']))).toMatchObject({ is: 'unrecognized' })
  expect(readPrompt(screen(box('>'), false))).toMatchObject({ is: 'unrecognized' })
  expect(readPrompt(screen(['>']))).toMatchObject({ is: 'unrecognized' })
  expect(readPrompt('not JSON')).toMatchObject({ is: 'unrecognized' })
})

test("agy's own screens at 40 columns read as empty, draft, command menu and unrecognized", () => {
  const notice = [' ┃ /config.', ' ┃ esc to dismiss']
  expect(readPrompt(screen([...notice, ...box('>')]))).toEqual({ is: 'empty' })
  expect(readPrompt(screen([...notice, ...box('> hello', ['             auto · Gemini 4 Neon · high'])]))).toEqual({
    is: 'draft',
  })
  const menu = [
    '> /add-dir             Add a director...',
    '  /agents              List available...',
    '   ↓ 46 more',
    '',
  ]
  const menuFooter = ['  ↑/↓ Navigate · enter Select · tab Comp', 'esc to cancel']
  expect(readPrompt(screen([...notice, ...box('> /', [...menu, ...menuFooter])]))).toEqual({ is: 'draft' })
  const setup = [
    '    tokyo night',
    '    [Next]',
    '',
    '  ↑/↓ Navigate · enter Confirm',
    '             auto · Gemini 4 Neon · high',
  ]
  expect(readPrompt(screen(setup))).toEqual({
    is: 'unrecognized',
    why: "the inbox could not find agy's prompt on screen",
  })
  expect(readPrompt(screen(box('>', ['? for shortcuts\t\t\t auto · Gemini 4 Neon · high'])))).toEqual({ is: 'empty' })
})

test('the hint agy shows after a mode switch leaves the prompt empty', () => {
  const prompt = (text: string, width: number) => {
    const rule = '─'.repeat(width)
    return readPrompt(screen([rule, `> ${text}`, rule, '? for shortcuts']))
  }
  expect(prompt('Plan mode: research & plan only (shift+tab to cycle)', 80)).toEqual({ is: 'empty' })
  expect(prompt('Auto mode: edits & safe commands aut...', 42)).toEqual({ is: 'empty' })
  expect(prompt('Accept-edits mo...', 21)).toEqual({ is: 'empty' })
  expect(prompt('Plan mode: r...', 42)).toEqual({ is: 'draft' })
  for (const draft of ['Auto mode: turn it off', 'Plan...'])
    expect(readPrompt(screen(box(`> ${draft}`)))).toEqual({ is: 'draft' })
})

const commands = (width: number) => {
  const task = (id: number) =>
    `  ● [00:05:12] sleep ${id} && echo "a rather long message"`.slice(0, width - 11) + '... running'
  return [task(67), task(66), '  ● Agent(self: S...', '  ↓ 4 more', '─'.repeat(width)]
}

test('the box of background commands under the prompt leaves it empty or a draft', () => {
  for (const width of [40, 86]) {
    const under = (text: string, footer: string) => ['  Started.', '', ...box(text, [...commands(width), footer])]
    expect(readPrompt(screen(under('>', '? for shortcuts  auto · high · 7 task(s) · /tasks')))).toEqual({ is: 'empty' })
    expect(readPrompt(screen(under('> hello', '   auto · high · 7 task(s) · /tasks')))).toEqual({ is: 'draft' })
    expect(readPrompt(screen(under('>', 'esc to cancel   auto · high · 7 task(s)')))).toEqual({ is: 'wait' })
  }
})

test('while agy reports working, only its screen says whether the prompt takes a message', async () => {
  const reading = (footer: string, state = 'working') =>
    readAgyPrompt(
      async args => ({
        code: 0,
        stderr: '',
        stdout:
          args[1] === 'get'
            ? JSON.stringify({ foreground: { pid: 7 }, status: { state, app: 'antigravity' } })
            : screen(box('>', [...commands(40), footer])),
      }),
      'hc',
      't1',
      7,
    )
  expect(await reading('? for shortcuts')).toEqual({ is: 'empty' })
  expect(await reading('esc to cancel')).toEqual({ is: 'wait' })
  expect(await reading('select a model')).toMatchObject({ is: 'unrecognized' })
})

test("the review /artifact opens over a waiting plan's prompt holds a message", async () => {
  const reading = (...below: string[]) =>
    readAgyPrompt(
      async args => ({
        code: 0,
        stderr: '',
        stdout:
          args[1] === 'get'
            ? JSON.stringify({
                foreground: { pid: 7 },
                status: { state: 'blocked', kind: 'permission', msg: 'Approve plan', app: 'antigravity' },
              })
            : screen(box('>', below)),
      }),
      'hc',
      't1',
      7,
    )
  expect(await reading('? for shortcuts')).toEqual({ is: 'empty' })
  const keys = 'Keyboard: ↑/↓ Navigate  y/n Approve/reject'
  expect(await reading('Action required (1 left)', '› □ new implementation_plan.md', '', keys)).toEqual({ is: 'wait' })
  expect(await reading('select a model')).toMatchObject({ is: 'unrecognized' })
})

test('a blank prompt in a different foreground process is not read', async () => {
  const read = async (args: readonly string[]) => ({
    code: 0,
    stderr: '',
    stdout:
      args[1] === 'get'
        ? JSON.stringify({ foreground: { pid: 7 }, status: { state: 'idle', app: 'antigravity' } })
        : screen(box('>')),
  })
  expect(await readAgyPrompt(read, 'hc', 't1', 8)).toEqual({ is: 'wait' })
  expect(await readAgyPrompt(read, 'hc', 't1', 7)).toEqual({ is: 'empty' })
})
