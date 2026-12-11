import { expect, test } from 'bun:test'

import { injectedSteps, NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import { payloadsOf, replay, summary } from './replay'

const turn = (id: string, probe: string, ...middle: string[]) => [
  `${id} prompt ${probe}`,
  `${id} turn-start`,
  ...middle,
  `${id} turn-end NO_TOOL_CALL`,
]

test('the recorded TUI session gives one turn per prompt, a paused turn while its subagent runs, and a left event on /clear', () => {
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
    '790f left for 38f5',
    '38f5 started',
    ...turn('38f5', 'PROBE-N'),
  ])
})

test('a prompt after Esc cuts off the unstopped turn, and ask_question emits dialog-answered', () => {
  expect(replay(payloadsOf('hooks-esc.json')).events.map(summary)).toEqual([
    'e20c started',
    ...turn('e20c', 'PROBE-B', 'e20c tool run_command'),
    'e20c prompt PROBE-C',
    'e20c turn-start',
    'e20c turn-cut-off',
    ...turn('e20c', 'PROBE-D', 'e20c dialog-answered'),
    ...turn('e20c', 'PROBE-E', 'e20c tool read_file', 'e20c tool call_mcp_tool'),
  ])
})

test('an agy -p run fires the same hooks as the TUI', () => {
  expect(replay(payloadsOf('hooks-print.json')).events.map(summary)).toEqual([
    'f727 started',
    ...turn('f727', 'PROBE-P'),
  ])
})

test('resumed comes only from PreInvocation 0 with initialNumSteps above 1 on an unseen root', () => {
  const [, firstPrompt, stop] = payloadsOf('hooks-print.json')
  const meta = { cwd: '/repo/app', transcriptPath: '/tmp/transcript_full.jsonl' }
  const resumedPrompt = { ...firstPrompt, ...meta, initialNumSteps: 5 }
  const resumed = replay([resumedPrompt, stop].filter(p => p !== undefined))
  expect(resumed.events[0]).toEqual({
    kind: 'resumed',
    session: 'f7273500-f92b-452d-b270-a7b2ca15234a',
    cwd: '/repo/app',
    transcriptPath: '/tmp/transcript_full.jsonl',
    initialNumSteps: 5,
  })
  expect(resumed.events.map(summary)).toEqual(['f727 resumed', ...turn('f727', 'PROBE-P')])

  const freshPrompt = { ...firstPrompt, ...meta, initialNumSteps: 1 }
  expect(replay([freshPrompt].filter(p => p !== undefined)).events.map(summary)).toEqual([
    'f727 started',
    'f727 prompt PROBE-P',
    'f727 turn-start',
  ])

  const earlier = replay(payloadsOf('hooks-esc.json')).tracker
  expect(
    replay(
      [resumedPrompt].filter(p => p !== undefined),
      earlier,
    ).events.map(summary),
  ).toEqual(['e20c left for f727', 'f727 resumed', 'f727 prompt PROBE-P', 'f727 turn-start'])
})

test('a new prompt while a turn is paused cuts it off, while a repeated prompt after server cut-off starts anew', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: 'first' }
  const paused = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false },
  ])
  const different = replay(
    [{ ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'second' }],
    paused.tracker,
    true,
  )
  expect(different.events.map(summary)).toEqual(['r turn-cut-off', 'r prompt second', 'r turn-start'])

  const sameAfterEsc = replay(
    [{ ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'first' }],
    paused.tracker,
    false,
  )
  expect(sameAfterEsc.events.map(summary)).toEqual(['r prompt first', 'r turn-start'])
})

test('repeating the paused prompt after a fullyIdle Stop is a continuation the person did not type', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: 'first' }
  const ran = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'first' },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true },
  ])
  expect(ran.events.map(summary)).toEqual([
    'r started',
    'r prompt first',
    'r turn-start',
    'r turn-paused',
    'r turn-end NO_TOOL_CALL',
    'r continuation',
    'r turn-start',
    'r turn-end NO_TOOL_CALL',
  ])

  const normalRepeat = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'first' },
  ])
  expect(normalRepeat.events.map(summary)).toEqual([
    'r started',
    'r prompt first',
    'r turn-start',
    'r turn-end NO_TOOL_CALL',
    'r prompt first',
    'r turn-start',
  ])
})

test('child Stop carries fullyIdle so a paused subagent reads apart from an ended one', () => {
  const pausedChild = parseHook(
    JSON.stringify({
      hookEventName: 'Stop',
      conversationId: 'child-1',
      rootConversationId: 'root-1',
      lastUserInput: '',
      terminationReason: 'NO_TOOL_CALL',
      error: '',
      fullyIdle: false,
    }),
  )
  const endedChild = parseHook(
    JSON.stringify({
      hookEventName: 'Stop',
      conversationId: 'child-1',
      rootConversationId: 'root-1',
      lastUserInput: '',
      terminationReason: 'NO_TOOL_CALL',
      error: '',
      fullyIdle: true,
    }),
  )
  if (pausedChild.kind === 'unreadable' || endedChild.kind === 'unreadable') throw new Error('expected valid hooks')
  expect(turnEvents(NO_TRACKER, pausedChild, true).events).toEqual([
    { kind: 'child-activity', session: 'root-1', child: 'child-1', hook: 'Stop', fullyIdle: false },
  ])
  expect(turnEvents(NO_TRACKER, endedChild, true).events).toEqual([
    { kind: 'child-activity', session: 'root-1', child: 'child-1', hook: 'Stop', fullyIdle: true },
  ])
})

test('parseHook reads cwd, transcriptPath, and initialNumSteps, and explains unreadable payloads', () => {
  const [start, prompt, stop] = payloadsOf('hooks-print.json')
  const why = (payload: unknown) => {
    const parsed = parseHook(typeof payload === 'string' ? payload : JSON.stringify(payload))
    return parsed.kind === 'unreadable' ? parsed.why : null
  }
  expect(why('not json')).toBe('the hook payload is not JSON')
  expect(why({ ...start, hookEventName: 'PreToolUse' })).toBe('unknown hookEventName "PreToolUse"')
  expect(why({ ...prompt, invocationNum: '0' })).toBe('PreInvocation has no number invocationNum')
  expect(why({ ...prompt, initialNumSteps: '5' })).toBe('PreInvocation has no number initialNumSteps')
  expect(why({ ...start, cwd: 42 })).toBe('SessionStart has no text cwd')
  expect(why({ ...start, transcriptPath: 42 })).toBe('SessionStart has no text transcriptPath')
  expect(why({ ...stop, fullyIdle: undefined })).toBe('Stop has no boolean fullyIdle')
  expect(why({ ...start, rootConversationId: '' })).toBe('SessionStart has no text rootConversationId')
})

test('a Stop on an unseen conversation ends its turn without emitting resumed', () => {
  const stop = parseHook(JSON.stringify(payloadsOf('hooks-print.json')[2]))
  if (stop.kind === 'unreadable') throw new Error(stop.why)
  expect(turnEvents(NO_TRACKER, stop, true).events.map(summary)).toEqual(['f727 turn-end NO_TOOL_CALL'])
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
