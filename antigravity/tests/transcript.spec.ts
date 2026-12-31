import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { flattenConversation } from '../../core/domain/conversation'
import { conversationTurns, isTranscriptTurnEnded, lastReply, readTranscript, runningCommands } from '../src/transcript'
import { readTranscriptSteps } from '../src/transcript-file'
import { fixtureText } from './replay'

const simple = fixtureText('transcript-simple.jsonl')
const denied = fixtureText('transcript-denied.jsonl')
const tools = fixtureText('transcript-tools.jsonl')

test('readTranscript parses recorded agy 1.5.28 transcripts including tool-only steps and permission errors', () => {
  const s = readTranscript(simple)
  expect(s.unreadable).toBe(0)
  expect(s.steps).toHaveLength(2)
  expect(lastReply(s.steps)).toBe('manage_task\n"You answer the user\'s message directly in plain"')

  const d = readTranscript(denied)
  expect(d.unreadable).toBe(0)
  expect(d.steps).toHaveLength(5)
  expect(d.steps[3]?.content).toBe('')
  expect(d.steps[3]?.toolCalls).toEqual([
    { name: 'mcp_spike_srv_record', args: { title: 'control-1', toolSummary: 'Record control-1 entry' } },
  ])
  expect(d.steps[4]?.error).toContain('permission check failed')
  expect(lastReply(d.steps)).toBe('')

  const t = readTranscript(tools)
  expect(t.unreadable).toBe(0)
  expect(t.steps).toHaveLength(17)
  expect(lastReply(t.steps)).toBe(
    'Called `record` with title `"default-mode-1"` — succeeded (`ok: record {"title":"default-mode-1"}`).',
  )
})

test('readTranscript skips and counts malformed lines', () => {
  const broken = `not-json\n${simple}{"step_index":"bad","source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE"}\n`
  const full = readTranscript(broken)
  expect(full.steps).toHaveLength(2)
  expect(full.unreadable).toBe(2)
})

test('a read starting inside a transcript line keeps the next step without reporting the fragment as unreadable', async () => {
  const path = join(import.meta.dir, 'fixtures', 'transcript-simple.jsonl')
  const logs: string[] = []
  const steps = await readTranscriptSteps(path, Buffer.byteLength(simple) - 1, line => logs.push(line))

  expect(steps).toEqual(readTranscript(simple).steps.slice(1))
  expect(logs).toEqual([])
})

test('readTranscript decodes agy 1.5.27 JSON-encoded argument strings while keeping plain 1.5.28 values', () => {
  const line = JSON.stringify({
    step_index: 1,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    tool_calls: [
      {
        name: 'ask_question',
        args: {
          questions: '[{"question":"Color?","options":["Red","Blue"]}]',
          note: '"quoted-1527"',
          plainId: '123',
        },
      },
    ],
  })
  const parsed = readTranscript(line)
  expect(parsed.unreadable).toBe(0)
  expect(parsed.steps[0]?.toolCalls[0]?.args).toEqual({
    questions: [{ question: 'Color?', options: ['Red', 'Blue'] }],
    note: 'quoted-1527',
    plainId: '123',
  })
})

test('lastReply joins multiple PLANNER_RESPONSE steps after the last USER_INPUT, skips ERROR steps, and is empty after Esc', () => {
  const steps = readTranscript(
    [
      JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nFirst\n</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'Old answer',
      }),
      JSON.stringify({
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nSecond\n</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'Checking now.',
      }),
      JSON.stringify({
        step_index: 4,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'ERROR',
        content: 'Broken text',
      }),
      JSON.stringify({
        step_index: 5,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'All green.',
      }),
    ].join('\n'),
  ).steps
  expect(lastReply(steps)).toBe('Checking now.\n\nAll green.')

  const afterEsc = readTranscript(
    [
      JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nFirst\n</USER_REQUEST>',
      }),
      JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'Done.' }),
      JSON.stringify({
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nCancelled\n</USER_REQUEST>',
      }),
    ].join('\n'),
  ).steps
  expect(lastReply(afterEsc)).toBe('')
})

test('conversationTurns unwraps prompts, skips SYSTEM_SDK and inbox tools, keeps agy SYSTEM steps, and formats dialogs cleanly', () => {
  const deniedFlat = flattenConversation(conversationTurns(readTranscript(denied).steps))
  expect(deniedFlat).not.toContain('<USER_REQUEST>')
  expect(deniedFlat).not.toContain('<ADDITIONAL_METADATA>')
  expect(deniedFlat).not.toContain('<USER_SETTINGS_CHANGE>')
  expect(deniedFlat).toContain('Person: Spike question.')
  expect(deniedFlat).toContain('Agent was denied permission: permission check failed')
  expect(deniedFlat).not.toContain('Agent called spike_srv_record')

  const toolsFlat = flattenConversation(conversationTurns(readTranscript(tools).steps))
  expect(toolsFlat).toContain('Agent called spike_srv_record')
  expect(toolsFlat).toContain('Agent was denied permission: permission check failed for mcp "spike_srv/close"')

  const synthetic = readTranscript(
    [
      JSON.stringify({
        step_index: 0,
        source: 'SYSTEM_SDK',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content: '<SYSTEM_MESSAGE>\ninbox: guidance text\n</SYSTEM_MESSAGE>',
      }),
      JSON.stringify({
        step_index: 1,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content:
          'The following is a <SYSTEM_MESSAGE>.\n\n<SYSTEM_MESSAGE>\nsubagent reported notes.txt\n</SYSTEM_MESSAGE>',
      }),
      JSON.stringify({
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nRun checks\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>',
      }),
      JSON.stringify({
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: '',
        tool_calls: [
          { name: 'run_command', args: { CommandLine: 'npm test' } },
          { name: 'edit_file', args: { Path: 'src/app.ts' } },
          { name: 'write_file', args: { Path: 'src/new.ts' } },
          { name: 'mcp_inbox_inbox_record', args: { title: 'skip me' } },
          { name: 'call_mcp_tool', args: { ServerName: 'inbox_inbox', ToolName: 'close', Arguments: {} } },
          { name: 'call_mcp_tool', args: { ServerName: 'docs_srv', ToolName: 'search', Arguments: {} } },
          {
            name: 'ask_question',
            args: {
              questions: [
                { question: 'Season?', options: ['summer', 'winter'] },
                { question: 'Pet?', options: ['cat', 'dog'] },
              ],
            },
          },
        ],
      }),
      JSON.stringify({
        step_index: 4,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        content: 'Created At: t\nCompleted At: t\nListening at http://localhost:3000',
      }),
      JSON.stringify({ step_index: 5, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({ step_index: 6, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({ step_index: 7, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({ step_index: 8, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({ step_index: 9, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({
        step_index: 10,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        content: 'Created At: t\nCompleted At: t\nDuration: 22s\nA1: summer\nA2: a parrot',
      }),
      JSON.stringify({
        step_index: 11,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'Deployed.',
        tool_calls: [
          {
            name: 'ask_question',
            args: { questions: [{ question: 'Pick color?', options: ['Red', 'Blue'] }] },
          },
        ],
      }),
      JSON.stringify({ step_index: 12, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'A1: User Skipped' }),
    ].join('\n'),
  ).steps

  const flat = flattenConversation(conversationTurns(synthetic))
  expect(flat).not.toContain('guidance text')
  expect(flat).not.toContain('inbox_inbox')
  expect(flat).not.toContain('Duration: 22s')
  expect(flat).not.toContain('A1: summer')
  expect(flat).toContain('Agent agy: subagent reported notes.txt')
  expect(flat).toContain('Person: Run checks')
  expect(flat).toContain('Agent ran: npm test')
  expect(flat).toContain('Agent URL in output: http://localhost:3000')
  expect(flat).toContain('Agent edited src/app.ts')
  expect(flat).toContain('Agent edited src/new.ts')
  expect(flat).toContain('Agent called docs_srv/search')
  expect(flat).toContain(
    'Agent asked the user in a dialog: "Season?" (options: summer / winter); "Pet?" (options: cat / dog); answer: summer; a parrot',
  )
  expect(flat).toContain(
    'Agent asked the user in a dialog: "Pick color?" (options: Red / Blue); the user dismissed it without answering',
  )
  expect(flat).toContain('Agent: Deployed.')
})

test('isTranscriptTurnEnded matches only a final tool-free reply without falsely ending live or denied turns', () => {
  const step = (row: Record<string, unknown>) => readTranscript(JSON.stringify(row)).steps
  const user0 = step({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'hi' })
  const oldReply = [
    ...user0,
    ...step({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'old' }),
  ]
  const user2 = [
    ...oldReply,
    ...step({ step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'next' }),
  ]

  expect(isTranscriptTurnEnded(oldReply, 2)).toBe(false)
  expect(isTranscriptTurnEnded(user2, 3)).toBe(false)
  expect(
    isTranscriptTurnEnded(
      [
        ...user2,
        ...step({
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 10' } }],
        }),
      ],
      3,
    ),
  ).toBe(false)
  expect(
    isTranscriptTurnEnded(
      [
        ...user2,
        ...step({
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'date' } }],
        }),
        ...step({ step_index: 4, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'ok' }),
      ],
      3,
    ),
  ).toBe(false)

  const finalReply = [
    ...user2,
    ...step({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'all done' }),
  ]
  expect(isTranscriptTurnEnded(finalReply, 3)).toBe(true)

  expect(
    isTranscriptTurnEnded(
      [...user2, ...step({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'ERROR', content: '' })],
      3,
    ),
  ).toBe(false)
  expect(
    isTranscriptTurnEnded(
      [
        ...user2,
        ...step({
          step_index: 3,
          source: 'MODEL',
          type: 'GENERIC',
          status: 'ERROR',
          error: 'permission check failed: user denied permission',
          content: '',
        }),
      ],
      3,
    ),
  ).toBe(false)

  const toolCanceled = [
    ...user2,
    ...step({
      step_index: 3,
      source: 'MODEL',
      type: 'GENERIC',
      status: 'CANCELED',
      content: 'Created At: t\nStep was canceled',
    }),
  ]
  expect(toolCanceled.at(-1)?.status).toBe('CANCELED')
  expect(isTranscriptTurnEnded(toolCanceled, 3)).toBe(true)
  expect(isTranscriptTurnEnded(toolCanceled, 4)).toBe(false)

  const plannerCanceledNoContent = [
    ...user2,
    ...step({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'CANCELED' }),
  ]
  expect(plannerCanceledNoContent.at(-1)?.status).toBe('CANCELED')
  expect(plannerCanceledNoContent.at(-1)?.content).toBe('')
  expect(isTranscriptTurnEnded(plannerCanceledNoContent, 3)).toBe(true)
  expect(lastReply(plannerCanceledNoContent)).toBe('')

  const plannerCanceledNullContent = [
    ...user2,
    ...step({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'CANCELED', content: null }),
  ]
  expect(plannerCanceledNullContent.at(-1)?.status).toBe('CANCELED')
  expect(isTranscriptTurnEnded(plannerCanceledNullContent, 3)).toBe(true)

  const canceledThenContinued = [
    ...toolCanceled,
    ...step({
      step_index: 4,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }],
    }),
  ]
  expect(isTranscriptTurnEnded(canceledThenContinued, 3)).toBe(false)
})

test('runningCommands names the background commands with no end, and null for work the steps do not name', () => {
  const read = (steps: Record<string, unknown>[], first = 0) =>
    runningCommands(
      readTranscript(steps.map((s, i) => JSON.stringify({ step_index: first + i, ...s })).join('\n')).steps,
    )
  const request = { source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'go' }
  const started = (task: number, command: string) => ({
    source: 'MODEL',
    type: 'GENERIC',
    status: 'RUNNING',
    content: `Created At: t\nTool is running as a background task with task id: c1/task-${task}\nTask Description: ${command}\nTask logs are available at: /tmp/${task}.log`,
  })
  const told = (content: string) => ({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', content })
  const both = [request, started(1, 'npm run dev'), started(2, 'npm test')]

  expect(read(both)).toEqual(['npm run dev', 'npm test'])
  expect(read([...both, told('Task id "c1/task-2" finished with result: ok')])).toEqual(['npm run dev'])
  expect(read([...both, told('Task id "c1/task-1" was canceled with output: ')])).toEqual(['npm test'])
  expect(
    read([...both, told('All your subagents and background tasks have been stopped due to server restart')]),
  ).toEqual([null])
  expect(read(both, 40)).toEqual([null, 'npm run dev', 'npm test'])
  expect(read([request, { ...started(3, 'npm run dev'), step_index: 2 }])).toEqual([null, 'npm run dev'])
  const subagent = {
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    tool_calls: [{ name: 'invoke_subagent', args: { Role: 'reader' } }],
  }
  expect(read([request, subagent, started(2, 'npm run dev')])).toEqual([null, 'npm run dev'])
  const unnamed = { source: 'MODEL', type: 'GENERIC', status: 'RUNNING', content: 'Step is still running' }
  expect(read([request, unnamed, started(2, 'npm run dev')])).toEqual([null, 'npm run dev'])
  expect(read([request])).toEqual([null])
})
