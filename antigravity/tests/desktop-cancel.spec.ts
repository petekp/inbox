import { afterEach, expect, test } from 'bun:test'
import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { withQueueNotConfirmed } from '../../core/runtime/message-moves'
import { appLogPath } from '../src/app-log'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_B, CONV_META, DESKTOP, makeDesktopServer, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function setupCancelWorld() {
  const s = await makeDesktopServer(folders)
  const transcriptPath = join(s.dir, 'transcript_full.jsonl')
  const updates: string[] = []
  const writeSteps = async (rows: Record<string, unknown>[], atMs: number) => {
    await writeFile(transcriptPath, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
    const sec = atMs / 1000
    await utimes(transcriptPath, sec, sec)
  }
  const deps: HookDeps = {
    dir: s.dir,
    now: s.clock,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => DESKTOP,
    startUpdate: (_id, mode) => updates.push(mode ?? 'exchange'),
    log: () => undefined,
  }
  const fire = (payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({
        conversationId: CONV_A,
        rootConversationId: CONV_A,
        transcriptPath,
        lastUserInput: '',
        cwd: s.dir,
        ...payload,
      }),
      deps,
    )
  const poll = async () =>
    (
      (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
        structuredContent: {
          pendingMessages: { deliveryId: string; text: string }[]
          needsYou: { questions: { id: string; type: string; title: string; actions: unknown[] }[] }
        }
      }
    ).structuredContent

  const stopped: string[] = []
  const stop = async (id: string, atMs: number) => {
    stopped.push(stopLine(id, atMs))
    await mkdir(dirname(appLogPath(s.dir)), { recursive: true })
    await writeFile(appLogPath(s.dir), `${stopped.join('\n')}\n`)
  }

  await fire({ hookEventName: 'SessionStart' })
  await writeSteps(
    [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' }],
    s.clock(),
  )
  await fire({
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: 'run tests',
  })
  await s.tool(
    'record',
    { kind: 'question', ask: 'Deploy?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const qid = (await poll()).needsYou.questions[0]?.id ?? ''
  return { s, deps, writeSteps, fire, poll, stop, qid, updates }
}

const REQUEST = { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' }
const RUNNING_COMMAND = { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'RUNNING', content: 'sleep 45' }

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function stopLine(id: string, atMs: number): string {
  const at = new Date(atMs)
  const day = `${pad(at.getMonth() + 1)}${pad(at.getDate())}`
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}903`

  return `ERROR: logging before google.Init: I${day} ${time}   14023 cascade_manager.go:3616] Cancel requested for cascade ${id} (kill_background_tasks=false)`
}

for (const [when, steps] of [
  ['while the agent thinks', [REQUEST]],
  ['while a command runs', [REQUEST, RUNNING_COMMAND]],
] as const)
  test(`a turn stopped ${when} ends once the app's log has named its stop for 5 s, and an answer then goes out once`, async () => {
    const { s, writeSteps, fire, poll, stop, qid } = await setupCancelWorld()
    const isRunning = async () => (await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning
    await writeSteps([...steps], s.clock())
    await s.tool(
      'inbox_press',
      { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A },
      { [CONV_META]: CONV_A },
    )

    s.advance(8_000)
    await stop(CONV_B, s.clock())
    s.advance(6_000)
    expect((await poll()).pendingMessages).toEqual([])
    expect(await isRunning()).toBe(true)

    await stop(CONV_A, s.clock())
    s.advance(3_000)
    expect((await poll()).pendingMessages).toEqual([])
    expect(await isRunning()).toBe(true)
    s.advance(3_000)
    expect((await poll()).pendingMessages.map(m => m.text)).toEqual([expect.stringContaining('Yes')])
    expect(await isRunning()).toBe(false)
    expect((await poll()).pendingMessages).toEqual([])

    await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 3, lastUserInput: 'think longer' })
    s.advance(60_000)
    await poll()
    expect(await isRunning()).toBe(true)
    await s.server.end()
  })

for (const [what, action, text, before] of [
  ['an answer', 'answer', 'Re "Deploy?": Yes', 'queued'],
  ['an answer that read not confirmed', 'answer', 'Re "Deploy?": Yes', 'unconfirmed'],
  ['a Done notice', 'done', 'Done: Rotate the key', 'queued'],
] as const)
  test(`${what} that joins a turn already starting reads arrived once the transcript has held it for 10 s`, async () => {
    const { s, writeSteps, fire, poll, qid } = await setupCancelWorld()
    const ids = { [ROOT_META]: CONV_A, [CONV_META]: CONV_A }
    await s.tool('record', { kind: 'task', ask: 'Rotate the key', context: 'Needed.' }, ids)
    const read = () => agyStore.readState(s.dir, CONV_A)
    const task = (await read()).ledger.items.find(item => item.kind === 'task')?.id ?? ''
    const id = action === 'done' ? task : qid
    const deliveryState = async () => (await read()).lastActions[id]?.delivery?.state
    const written = (step_index: number, content: string) => ({
      ...REQUEST,
      step_index,
      content: `<USER_REQUEST>\n${content}\n</USER_REQUEST>`,
      created_at: `${new Date(s.clock()).toISOString().slice(0, 19)}Z`,
    })
    const begin = (initialNumSteps: number, lastUserInput: string) =>
      fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps, lastUserInput })
    const stopHook = { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true }
    await fire(stopHook)
    const steps: Record<string, unknown>[] = [REQUEST, written(1, text)]
    s.advance(2_000)
    const press = action === 'done' ? { action, id } : { action, id, option: 'Yes' }
    await s.tool('inbox_press', { press, thread: CONV_A }, { [CONV_META]: CONV_A })
    let message: { deliveryId: string; text: string } | undefined
    for (let polls = 0; polls < 12 && !message; polls += 1) {
      s.advance(3_000)
      message = (await poll()).pendingMessages[0]
    }
    expect(message?.text).toContain(text)
    await s.tool(
      'inbox_delivery',
      { deliveryId: message?.deliveryId, outcome: { state: 'accepted', queuedId: null }, tab: 'needsYou' },
      { [CONV_META]: CONV_A },
    )
    await writeSteps(steps, s.clock())
    await begin(2, 'run tests')
    if (before === 'unconfirmed') await agyStore.updateState(s.dir, CONV_A, x => withQueueNotConfirmed(x))
    s.advance(12_000)
    await poll()
    expect(await deliveryState()).toBe(before)

    steps.push(written(2, message?.text ?? ''))
    await writeSteps(steps, s.clock())
    s.advance(3_000)
    await poll()
    expect(await deliveryState()).toBe(before)
    s.advance(8_000)
    expect((await poll()).pendingMessages).toEqual([])
    expect(await deliveryState()).toBe('arrived')
    expect((await read()).sent).toEqual([])

    const { lastTypedMessageAt } = (await read()).presence
    steps.push({ ...REQUEST, step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'ok' })
    await writeSteps(steps, s.clock())
    await fire(stopHook)
    await begin(4, message?.text ?? '')
    expect((await read()).presence.lastTypedMessageAt).toBe(lastTypedMessageAt)
    await s.server.end()
  })

test('a turn stopped while its first hook still runs ends too', async () => {
  const { s, deps, fire, poll, stop } = await setupCancelWorld()
  await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })
  s.advance(10_000)
  deps.processStartedAt = s.clock() - 300
  await stop(CONV_A, s.clock() - 150)
  await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 3, lastUserInput: 'wait, no' })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  s.advance(6_000)
  await poll()
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)
  await s.server.end()
})

test('a cancelled /inbox leaves nothing behind, and a request cancelled before it stays out of the next prompt', async () => {
  const { s, fire } = await setupCancelWorld()
  const prompt = (lastUserInput: string, initialNumSteps: number) =>
    fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps, lastUserInput })
  const read = () => agyStore.readState(s.dir, CONV_A)

  await prompt('/inbox ', 3)
  await prompt('fix the typo', 5)
  expect((await read()).turn.person).toBe('fix the typo')
  expect((await read()).presence.ledgerState).toBe('behind')

  await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })
  await agyStore.updateState(s.dir, CONV_A, x => ({ ...x, presence: { ...x.presence, ledgerState: 'current' } }))
  await prompt('/inbox ', 7)
  await prompt('add a test', 9)
  expect((await read()).presence.ledgerState).toBe('current')
  await s.server.end()
})

test('desktop ends a turn after a tool CANCELED step settles, waits while the transcript still grows, and records turn cut off', async () => {
  const { s, writeSteps, poll, qid, updates } = await setupCancelWorld()
  await s.tool('inbox_press', { press: { action: 'explain', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 60' } }],
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'CANCELED',
        content: 'Created At: t\nStep was canceled',
      },
    ],
    s.clock(),
  )

  s.advance(3_000)
  expect((await poll()).pendingMessages).toEqual([])
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 60' } }],
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'CANCELED',
        content: 'Created At: t\nStep was canceled',
      },
    ],
    s.clock(),
  )
  s.advance(4_000)
  expect((await poll()).pendingMessages).toEqual([])
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  s.advance(2_000)
  const afterSettle = await poll()
  expect(afterSettle.pendingMessages.length).toBe(1)
  const saved = await agyStore.readState(s.dir, CONV_A)
  expect(saved.presence.isTurnRunning).toBe(false)
  expect(saved.turn.cutOff).toBeDefined()
  expect(updates).toEqual([])
  await s.server.end()
})

test('desktop ends a turn after a contentless PLANNER_RESPONSE CANCELED step even with a running subagent', async () => {
  const { s, writeSteps, fire, poll, qid } = await setupCancelWorld()
  await fire({
    hookEventName: 'PostToolUse',
    toolCall: { id: 'c1', name: 'invoke_subagent', args: { Role: 'Worker', TypeName: 'research' } },
    result: '{"conversationId":"child-1"}',
    error: '',
    stepIdx: 1,
  })
  await s.tool('inbox_press', { press: { action: 'explain', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      { step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'CANCELED' },
    ],
    s.clock() - 6_000,
  )

  const after = await poll()
  expect(after.pendingMessages.length).toBe(1)
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)
  await s.server.end()
})

test('a CANCELED step followed by more steps stays running, and late hooks after a cancel or normal Stop leave the turn ended', async () => {
  const { s, writeSteps, fire, poll, qid } = await setupCancelWorld()

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'CANCELED',
        content: 'Step was canceled',
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }],
      },
    ],
    s.clock() - 10_000,
  )
  await s.tool('inbox_press', { press: { action: 'explain', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })
  expect((await poll()).pendingMessages).toEqual([])
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'CANCELED',
        content: 'Step was canceled',
      },
    ],
    s.clock() - 10_000,
  )
  const ended = await poll()
  expect(ended.pendingMessages.length).toBe(1)
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)
  await s.tool(
    'inbox_delivery',
    { deliveryId: ended.pendingMessages[0]?.deliveryId ?? '', outcome: { state: 'accepted', queuedId: null } },
    { [CONV_META]: CONV_A },
  )

  await fire({
    hookEventName: 'PostToolUse',
    toolCall: { id: 'c2', name: 'run_command', args: { CommandLine: 'sleep 60' } },
    result: '',
    error: 'canceled',
    stepIdx: 1,
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)

  await fire({
    hookEventName: 'PreInvocation',
    invocationNum: 1,
    initialNumSteps: 2,
    lastUserInput: 'run tests',
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)

  await fire({
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 3,
    lastUserInput: 'next turn',
  })
  await fire({
    hookEventName: 'Stop',
    terminationReason: 'NO_TOOL_CALL',
    error: '',
    fullyIdle: true,
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)

  await fire({
    hookEventName: 'PostToolUse',
    toolCall: { id: 'c3', name: 'run_command', args: { CommandLine: 'ls' } },
    result: 'ok',
    error: '',
    stepIdx: 4,
  })
  await fire({
    hookEventName: 'PreInvocation',
    invocationNum: 1,
    initialNumSteps: 5,
    lastUserInput: 'next turn',
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)
  await s.server.end()
})

test("the agent's own question dialog is Asks' first row, with no buttons, until it is answered or its turn is cancelled", async () => {
  const { s, writeSteps, fire, poll, qid } = await setupCancelWorld()
  const toolCall = {
    id: 'c1',
    name: 'ask_question',
    args: { questions: [{ question: 'Tea or coffee?', options: ['Tea', 'Coffee'], is_multi_select: false }] },
  }
  const ask = { hookEventName: 'PreToolUse', toolCall, stepIdx: 1 }
  const rows = async () => (await poll()).needsYou.questions.map(row => row.title)

  expect(await fire(ask)).toEqual({})
  const [dialog, question] = (await poll()).needsYou.questions
  expect(dialog).toMatchObject({ type: 'dialog', title: 'Tea or coffee?', actions: [] })
  expect(question?.id).toBe(qid)

  await fire({ ...ask, hookEventName: 'PostToolUse', result: 'A1: Tea', error: '' })
  expect(await rows()).toEqual(['Deploy?'])

  await fire(ask)
  expect(await rows()).toEqual(['Tea or coffee?', 'Deploy?'])
  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' },
      { step_index: 1, source: 'MODEL', type: 'GENERIC', status: 'CANCELED', content: 'Step was canceled' },
    ],
    s.clock() - 6_000,
  )
  expect(await rows()).toEqual(['Deploy?'])

  const typed = { hookEventName: 'PreInvocation', invocationNum: 0 }
  await fire({ ...typed, initialNumSteps: 3, lastUserInput: 'try again' })
  await fire(ask)
  expect(await rows()).toEqual(['Tea or coffee?', 'Deploy?'])
  await fire({ ...typed, initialNumSteps: 5, lastUserInput: 'leave it' })
  expect(await rows()).toEqual(['Deploy?'])

  await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })
  await fire(ask)
  expect(await rows()).toEqual(['Deploy?'])
  await s.server.end()
})
