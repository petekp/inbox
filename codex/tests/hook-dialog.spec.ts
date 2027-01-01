import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { closeItem } from '../../core/domain/ledger-close'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { recorded } from '../../core/runtime/session-presses'
import { answerMessage, dialogAnswersOf } from '../src/dialog-reply'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook-deps'
import type { HookInput } from '../src/hook-input'
import { readState, statePath, updateState } from '../src/state'
import { CODEX } from '../src/texts'
import { hookDeps, input, tempDir, turnRow } from './helpers'

type Question = { title: string; options?: string[] }

const DATABASE = { title: 'Which database should the API use?', options: ['Postgres (Recommended)', 'SQLite'] }

const herdrDeps = (dir: string): HookDeps => ({
  ...hookDeps(dir),
  herdrTerminal: {
    start: async () => undefined,
    end: async () => undefined,
    isHeldElsewhere: async () => false,
  },
})

const closeFirst = (dir: string, how: 'answered' | 'dismissed', outcome: string) =>
  updateState(
    dir,
    's1',
    s => ({ ...s, ledger: closeItem(s.ledger, s.ledger.items[0]?.id ?? '', { how, outcome }, 1500) }),
    () => 1500,
  )

const askDialog = (deps: HookDeps, questions: Question[], fields: Partial<HookInput> = {}) =>
  handleHook(
    input('PreToolUse', {
      tool_name: 'request_user_input_async',
      tool_use_id: 'call-1',
      tool_input: { questions },
      ...fields,
    }),
    deps,
  )

function reasonOf(answer: unknown): string {
  const { hookSpecificOutput: output } = answer as {
    hookSpecificOutput: { hookEventName: string; permissionDecision: string; permissionDecisionReason: string }
  }
  assert.equal(output.hookEventName, 'PreToolUse')
  assert.equal(output.permissionDecision, 'deny')

  return output.permissionDecisionReason
}

const agentRecords = (dir: string, args: Record<string, unknown>) =>
  updateState(
    dir,
    's1',
    s => recorded(CODEX, s, 'record', { kind: 'question', ...args }, 2000, TOOL_FIELDS, null).state,
    () => 2000,
  )

const openRows = async (dir: string) =>
  (await readState(dir, 's1')).ledger.items.map(({ kind, ask, options, rec }) => ({ kind, ask, options, rec }))

test("a dialog's question becomes an open row with its options and recommendation, and the dialog is refused", async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Build the API' }), deps)

  const reason = reasonOf(await askDialog(deps, [DATABASE]))

  assert.match(reason, /in the Inbox tab/)
  assert.doesNotMatch(reason, /\n|\.$/)
  assert.deepEqual(await openRows(dir), [
    { kind: 'question', ask: DATABASE.title, options: ['Postgres', 'SQLite'], rec: 'Postgres' },
  ])
})

test('each question of one dialog call gets its own row in order, even with the same options, and one without options is kept', async () => {
  const dir = tempDir()
  const answer = await askDialog(herdrDeps(dir), [
    { title: 'Deploy the API to staging?', options: ['Yes', 'No'] },
    { title: 'Deploy the API to production?', options: ['Yes', 'No'] },
    { title: 'What should the service be called?' },
  ])

  assert.match(reasonOf(answer), /your questions/)
  assert.deepEqual(await openRows(dir), [
    { kind: 'question', ask: 'Deploy the API to staging?', options: ['Yes', 'No'], rec: null },
    { kind: 'question', ask: 'Deploy the API to production?', options: ['Yes', 'No'], rec: null },
    { kind: 'question', ask: 'What should the service be called?', options: [], rec: null },
  ])
})

test('a dialog question the agent recorded earlier in the turn in other words adds no row, and the refusal names the open one', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it' }), deps)
  await agentRecords(dir, { ask: 'Merge PR #42 into next?', options: ['Merge', 'Wait'] })

  const answer = await askDialog(deps, [{ title: 'OK to merge #42 now that CI is green?', options: ['Yes', 'No'] }])

  assert.match(reasonOf(answer), /already open there as "Merge PR #42 into next\?"/)
  assert.deepEqual(
    (await openRows(dir)).map(r => r.ask),
    ['Merge PR #42 into next?'],
  )
})

test('a question the agent records after its dialog was refused keeps one row, in the same words or others, and a different one is added', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it' }), deps)
  await askDialog(deps, [DATABASE, { title: 'Merge PR #42 into next?', options: ['Merge', 'Wait'] }])

  await agentRecords(dir, { ask: DATABASE.title, options: ['Postgres', 'SQLite'], context: 'The API stores orders.' })
  await agentRecords(dir, { ask: 'OK to merge #42 now that CI is green?', options: ['Merge', 'Wait'] })
  await agentRecords(dir, { ask: 'Merge PR #43 into next?', options: ['Merge', 'Wait'] })

  const { items } = (await readState(dir, 's1')).ledger
  assert.deepEqual(
    items.map(i => i.ask),
    [DATABASE.title, 'Merge PR #42 into next?', 'Merge PR #43 into next?'],
  )
  assert.equal(items[0]?.context, 'The API stores orders.')
})

test('a dialog question the person dismissed before is refused with that, and adds no row', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await askDialog(deps, [DATABASE])
  await closeFirst(dir, 'dismissed', '')

  assert.match(reasonOf(await askDialog(deps, [DATABASE])), /the user dismissed it/)
  assert.deepEqual(await openRows(dir), [])
})

const PROCEED = 'How should I proceed?'

test('a dialog question is asked again after its answer in an earlier turn, but not in the turn that answered it', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it', turn_id: 't1' }), deps)
  await askDialog(deps, [{ title: 'Ready to merge?', options: ['Yes', 'No'] }])
  await closeFirst(dir, 'answered', 'No')

  assert.match(reasonOf(await askDialog(deps, [{ title: 'Ready to merge?', options: ['Yes', 'No'] }])), /answered/)
  assert.deepEqual(await openRows(dir), [])

  await handleHook(input('UserPromptSubmit', { prompt: 'Now go on', turn_id: 't2' }), deps)
  await askDialog(deps, [{ title: 'Ready to merge?', options: ['Yes', 'No'] }])
  assert.deepEqual(
    (await openRows(dir)).map(r => r.ask),
    ['Ready to merge?'],
  )
})

test('a dialog question with the title of another but other options gets its own row, in one call, in a later turn and after a dismissal', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Style it', turn_id: 't1' }), deps)
  await askDialog(deps, [
    { title: 'Which one?', options: ['Red', 'Blue'] },
    { title: 'Which one?', options: ['Serif', 'Sans'] },
    { title: PROCEED, options: ['Use Postgres', 'Use SQLite'] },
  ])
  await closeFirst(dir, 'dismissed', '')

  await handleHook(input('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' }), deps)
  await askDialog(deps, [
    { title: 'Which one?', options: ['Round', 'Square'] },
    { title: PROCEED, options: ['Deploy now', 'Wait for review'] },
    { title: PROCEED, options: ['Use SQLite', 'Use Postgres'] },
  ])

  assert.deepEqual(
    (await openRows(dir)).map(r => [r.ask, ...r.options]),
    [
      ['Which one?', 'Serif', 'Sans'],
      [PROCEED, 'Use Postgres', 'Use SQLite'],
      ['Which one?', 'Round', 'Square'],
      [PROCEED, 'Deploy now', 'Wait for review'],
    ],
  )
})

test('a dialog question that shares most words with one open from an earlier turn gets its own row', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  const options = ['Yes', 'No']
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it', turn_id: 't1' }), deps)
  await askDialog(deps, [{ title: 'Deploy the billing API to staging?', options }])
  await handleHook(input('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' }), deps)
  await askDialog(deps, [{ title: 'Deploy the billing API to production?', options }])

  assert.deepEqual(
    (await openRows(dir)).map(r => r.ask),
    ['Deploy the billing API to staging?', 'Deploy the billing API to production?'],
  )
})

test('the refusal names the options an open question keeps when the dialog gave others', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Ship it' }), deps)
  await agentRecords(dir, { ask: PROCEED, options: ['Use Postgres', 'Use SQLite'] })

  const reason = reasonOf(await askDialog(deps, [{ title: PROCEED, options: ['Deploy now', 'Wait'] }]))

  assert.match(reason, /was already open there .*, with the options "Use Postgres", "Use SQLite"/)
})

const tabPolled = (dir: string, tabSeenAt: number, tabInViewAt: number) =>
  updateState(
    dir,
    's1',
    s => ({ ...s, tabSeenAt, tabInViewAt }),
    () => tabSeenAt,
  )

test('outside Herdr the dialog opens, with its question saved, unless the Inbox tab is in view', async () => {
  const dir = tempDir()
  const later = { ...hookDeps(dir), now: () => 10_000_000 }

  assert.equal(await askDialog(later, [DATABASE]), null)
  assert.equal((await openRows(dir)).length, 1)

  const closedAt = 10_000_000 - 10_000
  await tabPolled(dir, closedAt, closedAt)
  assert.equal(await askDialog(later, [{ title: 'Which region?' }]), null)
  assert.equal((await openRows(dir)).length, 2)

  const lastPollAt = 10_000_000 - 4_000
  await tabPolled(dir, lastPollAt, 0)
  assert.equal(await askDialog(later, [{ title: 'What should the service be called?' }]), null)
  assert.equal((await openRows(dir)).length, 3)

  await tabPolled(dir, lastPollAt, lastPollAt)
  reasonOf(await askDialog(later, [{ title: 'Which port should it use?' }]))
  assert.equal((await openRows(dir)).length, 4)
})

test('a tab another app covers keeps the dialog closed while its page still speaks, until its own app is in front', async () => {
  const dir = tempDir()
  const pollAt = 10_000_000
  let at = pollAt + 60_000
  let front = 'ASN:0x0-0x3a03a'
  const deps = {
    ...hookDeps(dir),
    now: () => at,
    run: async () => ({ code: 0, stdout: `${front}:\n`, stderr: '' }),
  }
  await updateState(dir, 's1', s => ({
    ...s,
    tabSeenAt: pollAt,
    tabCoveredApp: { pid: process.pid, asn: 'ASN:0x0-0x33033' },
  }))

  reasonOf(await askDialog(deps, [DATABASE]))
  at = pollAt + 120_000
  assert.equal(await askDialog(deps, [{ title: 'What should the service be called?' }]), null)
  at = pollAt + 60_000
  front = 'ASN:0x0-0x33033'
  assert.equal(await askDialog(deps, [{ title: 'Which region?' }]), null)
})

test('an answer in a dialog that opened closes its row, and an answer in the inbox goes in the form that closes the dialog', async () => {
  const dir = tempDir()
  const deps = hookDeps(dir)
  await handleHook(input('UserPromptSubmit', { prompt: 'Build the API', turn_id: 't1' }), deps)
  await askDialog(deps, [{ title: 'Which region?' }, DATABASE], { turn_id: 't1' })
  const reply = [
    { questionItemId: '["request_user_input_async","call-1",1]', question: DATABASE.title, answer: 'SQLite' },
  ]
  const prompt = `<send_user_message_question_reply>\n${JSON.stringify(reply)}\n</send_user_message_question_reply>`
  await handleHook(input('UserPromptSubmit', { prompt, turn_id: 't1' }), deps)

  const { items, closed } = (await readState(dir, 's1')).ledger
  assert.deepEqual(
    items.map(i => i.ask),
    ['Which region?'],
  )
  assert.deepEqual(
    closed.map(c => [c.ask, c.how, c.outcome]),
    [[DATABASE.title, 'answered', 'SQLite']],
  )
  const [region] = items
  assert.ok(region)
  assert.deepEqual(dialogAnswersOf(answerMessage(region, 'East')), [{ callId: 'call-1', index: 0, answer: 'East' }])
})

test('the dialog stays closed when its questions were saved and a later step fails', async () => {
  const dir = tempDir()
  const failing = {
    ...herdrDeps(dir),
    onWrite: async () => {
      throw new Error('Timed out waiting for summary lock')
    },
  }

  reasonOf(await askDialog(failing, [DATABASE]))
  assert.equal((await openRows(dir)).length, 1)
})

test('the dialog opens when its questions cannot be saved', async () => {
  const dir = tempDir()
  const path = statePath(dir, 's1')
  mkdirSync(path, { recursive: true })

  assert.equal(await askDialog(herdrDeps(dir), [DATABASE]), null)
})

test('the dialog opens, and no row is added, for a call Codex refuses itself, a subagent, a delegate session and a run no person chats in', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  const execRollout = join(tempDir(), 'exec.jsonl')
  writeFileSync(execRollout, JSON.stringify({ type: 'session_meta', payload: { id: 's1', source: 'exec' } }))

  assert.equal(await askDialog(deps, []), null)
  assert.equal(await askDialog(deps, [DATABASE, { title: ' ' }]), null)
  assert.equal(await askDialog(deps, [{ title: 'Which one?', options: ['A', ' '] }]), null)
  assert.equal(await askDialog(deps, [DATABASE], { agent_id: 'sub1' }), null)
  assert.equal(await askDialog({ ...deps, delegate: async () => ({ parent: 't1' }) }, [DATABASE]), null)
  assert.equal(await askDialog(deps, [DATABASE], { transcript_path: execRollout }), null)
  assert.deepEqual(await openRows(dir), [])
})

test('a refused dialog in the rollout leaves no open dialog and no activity line, and one that opened keeps both', async () => {
  const dir = tempDir()
  const deps = herdrDeps(dir)
  const call = (callId: string, question: Question, output: string) => [
    {
      type: 'response_item',
      payload: {
        type: 'function_call',
        name: 'request_user_input_async',
        call_id: callId,
        arguments: JSON.stringify({ questions: [question] }),
      },
    },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: callId, output } },
  ]
  await handleHook(input('UserPromptSubmit', { prompt: 'Build the API', turn_id: 't1' }), deps)
  const reason = reasonOf(await askDialog(deps, [DATABASE], { turn_id: 't1' }))
  const rows = [
    ...call('call-1', DATABASE, `Tool call blocked by PreToolUse hook: ${reason}. Tool: request_user_input_async`),
    ...call('call-2', { title: 'Which region?', options: ['East', 'West'] }, '{"accepted":true}'),
  ]
  const rollout = join(tempDir(), 'rollout.jsonl')
  writeFileSync(rollout, [turnRow('task_started', 't1'), ...rows.map(row => JSON.stringify(row))].join('\n'))

  await handleHook(input('Stop', { turn_id: 't1', transcript_path: rollout, last_assistant_message: 'Done.' }), deps)

  const s = await readState(dir, 's1')
  assert.deepEqual(
    s.dialogQuestions.map(q => [q.callId, q.question]),
    [['call-2', 'Which region?']],
  )
  const database = s.ledger.items.find(i => i.ask === DATABASE.title)
  assert.ok(database)
  assert.equal(database.dialog, undefined)
  assert.deepEqual(s.pending[0]?.ex.activity, [
    'asked the user in a dialog: "Which region?" (options: East / West); still open, waiting on the user\'s answer',
  ])
})
