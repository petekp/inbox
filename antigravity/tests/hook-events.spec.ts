import { expect, test } from 'bun:test'

import { injectedSteps, NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import { payloadsOf, replay, summary } from './replay'

const turn = (id: string, probe: string, ...middle: string[]) => [
  `${id} prompt ${probe}`,
  `${id} turn-start`,
  ...middle,
  `${id} turn-end NO_TOOL_CALL`,
]

test('the recorded TUI session gives one turn per prompt, a paused turn while its subagent runs, and a clear', () => {
  expect(replay(payloadsOf('hooks-spike.json')).events.map(summary)).toEqual([
    '790f started',
    ...turn('790f', 'PROBE-G'),
    ...turn('790f', 'PROBE-H'),
    ...turn('790f', 'PROBE-I', '790f tool call_mcp_tool'),
    ...turn('790f', 'PROBE-J', '790f tool call_mcp_tool'),
    ...turn('790f', 'PROBE-K', '790f tool run_command'),
    ...turn('790f', 'PROBE-L'),
    ...turn(
      '790f',
      'PROBE-M',
      '790f tool invoke_subagent',
      '790f child 3fbb SessionStart',
      '790f child 3fbb PreInvocation',
      '790f turn-paused',
      '790f child 3fbb PostToolUse',
      '790f child 3fbb PreInvocation',
      '790f child 3fbb Stop',
    ),
    '790f cleared for 38f5',
    '38f5 started',
    ...turn('38f5', 'PROBE-N'),
  ])
})

test('a prompt after Esc, which fires no Stop, cuts off the turn Esc ended before the new one starts', () => {
  expect(replay(payloadsOf('hooks-esc.json')).events.map(summary)).toEqual([
    'e20c started',
    ...turn('e20c', 'PROBE-B', 'e20c tool run_command'),
    'e20c prompt PROBE-C',
    'e20c turn-start',
    'e20c turn-cut-off',
    ...turn('e20c', 'PROBE-D', 'e20c tool ask_question'),
    ...turn('e20c', 'PROBE-E', 'e20c tool read_file', 'e20c tool call_mcp_tool'),
  ])
})

test('an agy -p run fires the same hooks as the TUI', () => {
  expect(replay(payloadsOf('hooks-print.json')).events.map(summary)).toEqual([
    'f727 started',
    ...turn('f727', 'PROBE-P'),
  ])
})

test('a resumed conversation, whose first hook is PreInvocation 0 with no SessionStart, starts as resumed', () => {
  const [, firstPrompt, stop] = payloadsOf('hooks-print.json')
  const resumedPrompt = { ...firstPrompt, initialNumSteps: 5 }
  expect(replay([resumedPrompt, stop].filter(p => p !== undefined)).events.map(summary)).toEqual([
    'f727 resumed',
    ...turn('f727', 'PROBE-P'),
  ])
  const earlier = replay(payloadsOf('hooks-esc.json')).tracker
  expect(
    replay(
      [resumedPrompt].filter(p => p !== undefined),
      earlier,
    ).events.map(summary),
  ).toEqual(['e20c cleared for f727', 'f727 resumed', 'f727 prompt PROBE-P', 'f727 turn-start'])
})

test('a new prompt while a turn is paused for its subagent cuts that turn off', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: 'first' }
  const steps = [
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'second' },
  ]
  expect(replay(steps).events.map(summary).slice(-4)).toEqual([
    'r turn-paused',
    'r turn-cut-off',
    'r prompt second',
    'r turn-start',
  ])
})

test('a payload the host cannot read says why', () => {
  const [start, prompt, stop] = payloadsOf('hooks-print.json')
  const why = (payload: unknown) => {
    const parsed = parseHook(typeof payload === 'string' ? payload : JSON.stringify(payload))
    return parsed.kind === 'unreadable' ? parsed.why : null
  }
  expect(why('not json')).toBe('the hook payload is not JSON')
  expect(why({ ...start, hookEventName: 'PreToolUse' })).toBe('unknown hookEventName "PreToolUse"')
  expect(why({ ...prompt, invocationNum: '0' })).toBe('PreInvocation has no number invocationNum')
  expect(why({ ...stop, fullyIdle: undefined })).toBe('Stop has no boolean fullyIdle')
  expect(why({ ...start, rootConversationId: '' })).toBe('SessionStart has no text rootConversationId')
})

test('a Stop from a conversation this process has not seen still ends its turn', () => {
  const stop = parseHook(JSON.stringify(payloadsOf('hooks-print.json')[2]))
  if (stop.kind === 'unreadable') throw new Error(stop.why)
  expect(turnEvents(NO_TRACKER, stop).events.map(summary)).toEqual(['f727 resumed', 'f727 turn-end NO_TOOL_CALL'])
})

test('a hook prints only injectSteps, which agy reads strictly, or nothing', () => {
  expect(injectedSteps([])).toEqual({})
  expect(injectedSteps(['guidance'])).toEqual({ injectSteps: [{ systemMessage: { systemMessage: 'guidance' } }] })
})

test("agy's update_steps call gives the whole task list, and an unknown status leaves it a plain tool call", () => {
  const [start, prompt] = payloadsOf('hooks-print.json')
  const steps = (list: unknown) => ({
    ...prompt,
    hookEventName: 'PostToolUse',
    toolCall: { id: 'call_1', name: 'update_steps', args: { steps: list } },
    result: 'OK',
    error: '',
  })
  const known = [
    { status: 'in_progress', title: 'ALPHA' },
    { status: 'pending', title: 'BETA' },
    { status: 'done', title: 'GAMMA' },
  ]
  const [listed] = replay([start, prompt, steps(known)].filter(p => p !== undefined)).events.slice(-1)
  expect(listed).toEqual({
    kind: 'task-list',
    session: 'f7273500-f92b-452d-b270-a7b2ca15234a',
    steps: [
      { title: 'ALPHA', status: 'in-progress' },
      { title: 'BETA', status: 'pending' },
      { title: 'GAMMA', status: 'done' },
    ],
  })
  const unknown = replay([start, prompt, steps([{ status: 'skipped', title: 'ALPHA' }])].filter(p => p !== undefined))
  expect(unknown.events.map(summary).slice(-1)).toEqual(['f727 tool update_steps'])
})
