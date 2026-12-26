import { expect, test } from 'bun:test'

import {
  commandAnswer,
  injectedSteps,
  isInboxCommand,
  isTracker,
  NO_TRACKER,
  parseHook,
  turnEvents,
} from '../src/hook-events'
import { payloadsOf, replay, summary } from './replay'

const turn = (id: string, probe: string, ...middle: string[]) => [
  `${id} prompt ${probe}`,
  `${id} turn-start`,
  ...middle,
  `${id} turn-end NO_TOOL_CALL`,
]

const isSameTurnStart = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [a, b].every(p => p.hookEventName === 'PreInvocation' && p.invocationNum === 0) &&
  a.conversationId === b.conversationId &&
  a.lastUserInput === b.lastUserInput

test('the recorded TUI session gives one turn per prompt, a turn that ends while its subagent runs, and a left event on /clear', () => {
  const recorded = payloadsOf('hooks-spike.json').map((payload, i, all) => ({
    ...payload,
    isStartedByAgy: all.slice(0, i).some(earlier => isSameTurnStart(earlier, payload)),
  }))
  expect(replay(recorded).events.map(summary)).toEqual([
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
    ),
    '790f child 3fbb PostToolUse',
    '790f continuation',
    '790f turn-start',
    '790f child 3fbb PreInvocation',
    '790f child 3fbb Stop',
    '790f turn-end NO_TOOL_CALL',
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

test('a resumed session whose saved state still has a running turn cuts off the crashed turn before the new prompt', () => {
  const [, firstPrompt] = payloadsOf('hooks-print.json')
  const resumedPrompt = { ...firstPrompt, initialNumSteps: 5, lastUserInput: 'new prompt' }
  const r = replay(
    [resumedPrompt].filter(p => p !== undefined),
    NO_TRACKER,
    true,
  )
  expect(r.events.map(summary)).toEqual(['f727 resumed', 'f727 turn-cut-off', 'f727 prompt new', 'f727 turn-start'])
})

test('a reply ends the turn while background work runs, and the turn agy starts when it finishes was not typed', () => {
  const root = { conversationId: 'root-1', rootConversationId: 'root-1', lastUserInput: 'check files' }
  const child = { conversationId: 'child-1', rootConversationId: 'root-1', lastUserInput: '' }
  const stop = { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '' }
  const ran = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, ...stop, fullyIdle: false },
    { ...child, ...stop, fullyIdle: true },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, isStartedByAgy: true },
    { ...root, ...stop, fullyIdle: true },
  ])
  expect(ran.events.map(summary)).toEqual([
    'root started',
    'root prompt check',
    'root turn-start',
    'root turn-end NO_TOOL_CALL',
    'root child chil Stop',
    'root continuation',
    'root turn-start',
    'root turn-end NO_TOOL_CALL',
  ])
})

test('the same message typed twice while background work runs is two prompts', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: 'first' }
  const ran = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
  ])
  expect(ran.events.map(summary)).toEqual([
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
  expect(turnEvents(NO_TRACKER, pausedChild, { isTurnRunning: true, isStartedByAgy: false }).events).toEqual([
    { kind: 'child-activity', session: 'root-1', child: 'child-1', hook: 'Stop', fullyIdle: false },
  ])
  expect(turnEvents(NO_TRACKER, endedChild, { isTurnRunning: true, isStartedByAgy: false }).events).toEqual([
    { kind: 'child-activity', session: 'root-1', child: 'child-1', hook: 'Stop', fullyIdle: true },
  ])
})

test('parseHook accepts missing, null, or structured error and result on Stop and PostToolUse', () => {
  const [, prompt, stop] = payloadsOf('hooks-print.json')
  const nullErrStop = parseHook(JSON.stringify({ ...stop, error: null }))
  expect(nullErrStop.kind).toBe('Stop')
  if (nullErrStop.kind === 'Stop') expect(nullErrStop.error).toBe('')

  const objErrStop = parseHook(JSON.stringify({ ...stop, error: { code: 503, message: 'busy' } }))
  expect(objErrStop.kind).toBe('Stop')
  if (objErrStop.kind === 'Stop') expect(objErrStop.error).toBe('{"code":503,"message":"busy"}')

  const missingResultTool = parseHook(
    JSON.stringify({
      ...prompt,
      hookEventName: 'PostToolUse',
      toolCall: { id: 'c1', name: 'ask_question', args: { questions: [] } },
      result: null,
      error: undefined,
    }),
  )
  expect(missingResultTool.kind).toBe('PostToolUse')
  if (missingResultTool.kind === 'PostToolUse') {
    expect(missingResultTool.result).toBe('')
    expect(missingResultTool.error).toBe('')
  }
})

test('parseHook reads cwd, transcriptPath, and initialNumSteps, and explains unreadable payloads', () => {
  const [start, prompt, stop] = payloadsOf('hooks-print.json')
  const why = (payload: unknown) => {
    const parsed = parseHook(typeof payload === 'string' ? payload : JSON.stringify(payload))
    return parsed.kind === 'unreadable' ? parsed.why : null
  }
  expect(why('not json')).toBe('the hook payload is not JSON')
  expect(why({ ...start, hookEventName: 'PostInvocation' })).toBe('unknown hookEventName "PostInvocation"')
  expect(why({ ...prompt, invocationNum: '0' })).toBe('PreInvocation has no number invocationNum')
  expect(why({ ...prompt, initialNumSteps: '5' })).toBe('PreInvocation has no number initialNumSteps')
  expect(why({ ...start, cwd: 42 })).toBe('SessionStart has no text cwd')
  expect(why({ ...start, transcriptPath: 42 })).toBe('SessionStart has no text transcriptPath')
  expect(why({ ...stop, fullyIdle: undefined })).toBe('Stop has no boolean fullyIdle')
  expect(why({ ...start, rootConversationId: '' })).toBe('SessionStart has no text rootConversationId')
})

test('/inbox starts and ends no turn, and the next prompt runs as usual', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: '/inbox' }
  const ran = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'TERMINAL_CUSTOM_HOOK', error: '', fullyIdle: true },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'next' },
  ])
  expect(ran.events.map(summary)).toEqual(['r started', 'r prompt next', 'r turn-start'])
})

test('a turn agy starts on its own after /inbox while a background task runs continues as a turn', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: '/inbox' }
  const ran = replay([
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'TERMINAL_CUSTOM_HOOK', error: '', fullyIdle: false },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0, isStartedByAgy: true },
  ])
  expect(ran.events.map(summary)).toEqual(['r started', 'r continuation', 'r turn-start'])
})

test("agy CLI's completed name and the skill's name before 0.11.0 open the inbox too", () => {
  expect(['/inbox', '/inbox ', '/inbox:inbox ', '/inbox:open'].map(isInboxCommand)).toEqual([true, true, true, true])
  expect(['/inbox please', 'inbox', '/inbox:report'].map(isInboxCommand)).toEqual([false, false, false])
})

test('/inbox whose hook did not end the turn runs as a turn the person typed', () => {
  const root = { conversationId: 'r', rootConversationId: 'r', lastUserInput: '/inbox' }
  const ran = replay([
    { ...root, hookEventName: 'SessionStart' },
    { ...root, hookEventName: 'PreInvocation', invocationNum: 0 },
    { ...root, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true },
  ])
  expect(ran.events.map(summary)).toEqual(['r started', 'r prompt /inbox', 'r turn-start', 'r turn-end NO_TOOL_CALL'])
})

test('/inbox that cannot open the panel ends its turn with a warning line after the notes', () => {
  expect(commandAnswer(['note'], { isShown: false, text: 'why' })).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [{ systemMessage: { systemMessage: 'note' } }, { errorMessage: { userMessage: 'why' } }],
  })
})

test('/inbox with no way to open the panel ends its turn with only the notes', () => {
  expect(commandAnswer([], undefined)).toEqual({ terminationBehavior: 'terminate' })
  expect(commandAnswer(['note'], undefined)).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [{ systemMessage: { systemMessage: 'note' } }],
  })
})

test('/inbox that shows the panel adds a step, so agy ends its spinner', () => {
  expect(commandAnswer([], { isShown: true, text: 'Opened.' })).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [{ systemMessage: { systemMessage: 'The person typed /inbox. Opened.' } }],
  })
})

test('a Stop on an unseen conversation ends its turn without emitting resumed', () => {
  const stop = parseHook(JSON.stringify(payloadsOf('hooks-print.json')[2]))
  if (stop.kind === 'unreadable') throw new Error(stop.why)
  expect(turnEvents(NO_TRACKER, stop, { isTurnRunning: true, isStartedByAgy: false }).events.map(summary)).toEqual([
    'f727 turn-end NO_TOOL_CALL',
  ])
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

test('a saved tracker reads only in the shape the hook writes, with the fields an earlier build saved ignored', () => {
  const earlier = {
    root: 'r1',
    running: null,
    paused: { prompt: 'p', terminationReason: 'subagent' },
    afterPause: null,
  }
  expect(isTracker(NO_TRACKER)).toBe(true)
  expect(isTracker(earlier)).toBe(true)
  expect(isTracker({ root: 'r1', running: { prompt: 'p', isCommand: true } })).toBe(true)
  expect(isTracker({ root: 'r1', running: 'p' })).toBe(false)
  expect(isTracker({ root: 7, running: null })).toBe(false)
  expect(isTracker({ root: '', running: null })).toBe(false)
  expect(isTracker([])).toBe(false)
})
