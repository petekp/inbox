import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { handOver, HOOK_LIMIT_MS, QUEUE_START_MS } from '../src/handover'
import { handleHook } from '../src/hook'
import type { HookInput } from '../src/hook'
import { makeServer } from '../src/server'
import { readState, updateState } from '../src/state'
import { handedOverTag } from '../src/texts'
import { QUEUE_LOST_AFTER_MS } from '../src/rollout-arrivals'
import { removeStaleMarks, waitingOnWrite } from '../src/waiting-mark'
import { answerMessage } from '../src/dialog-reply'
import { fakeRunner, hookDeps, input, tempDir } from './helpers'
import { setup } from './server-fixtures'

const START = Date.parse('2026-12-28T10:00:00Z')
const PRESSED_AT = START + 10_000
const ANSWERS = [
  { row: 'i1', text: 'Re "Ship it?": No, stop', deliveryId: 'd1', queuedId: 'q1' },
  { row: 'i2', text: 'Re "Which port?": 4000', deliveryId: 'd2', queuedId: 'q2' },
]

type Queued = { id: string; text: string }
type Deletes = 'answers' | 'deletes and hangs up' | 'hangs up' | 'refuses'

const queuedOf = (answers: { queuedId: string; text: string }[]): Queued[] =>
  answers.map(a => ({ id: a.queuedId, text: a.text }))

function codexWithQueue(entries: Queued[], deletes: Deletes = 'answers') {
  const dir = tempDir()
  const cli = join(dir, 'codex')
  const queue = join(dir, 'queue.json')
  writeFileSync(queue, JSON.stringify(entries))
  writeFileSync(
    cli,
    [
      `#!${process.execPath}`,
      `const fs = require('node:fs')`,
      `const queue = ${JSON.stringify(queue)}`,
      `const answer = (id, result) => console.log(JSON.stringify({ id, result }))`,
      `require('node:readline').createInterface({ input: process.stdin }).on('line', line => {`,
      `  const { id, method, params } = JSON.parse(line)`,
      `  const entries = JSON.parse(fs.readFileSync(queue, 'utf8'))`,
      `  const input = text => [{ type: 'text', text, text_elements: [] }]`,
      `  if (method === 'initialize') answer(id, {})`,
      `  if (method === 'thread/queue/list' && ${deletes === 'refuses'}) process.exit(1)`,
      `  if (method === 'thread/queue/list')`,
      `    answer(id, { data: entries.map(e => ({ id: e.id, input: input(e.text) })), nextCursor: null })`,
      `  if (method === 'thread/queue/delete') {`,
      `    if (${deletes === 'hangs up'}) process.exit(1)`,
      `    fs.writeFileSync(queue, JSON.stringify(entries.filter(e => e.id !== params.queuedSubmissionId)))`,
      `    if (${deletes === 'deletes and hangs up'}) process.exit(1)`,
      `    answer(id, { deleted: entries.some(e => e.id === params.queuedSubmissionId) })`,
      `  }`,
      `})`,
    ].join('\n'),
  )
  chmodSync(cli, 0o755)

  const left = () => (JSON.parse(readFileSync(queue, 'utf8')) as Queued[]).map(e => e.id)
  const edit = (id: string, text: string) =>
    writeFileSync(queue, JSON.stringify(entries.map(e => (e.id === id ? { id, text } : e))))

  return { cli, left, edit }
}

const logRow = (at: number, type: string, payload: object) =>
  JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload })
const turnStart = logRow(START, 'event_msg', { type: 'task_started', turn_id: 't1' })
const interrupt = logRow(PRESSED_AT + 5_000, 'event_msg', { type: 'turn_aborted', turn_id: 't1' })
const hookText = (text: string) =>
  logRow(PRESSED_AT + 2_000, 'response_item', {
    type: 'message',
    role: 'developer',
    content: [{ type: 'input_text', text }],
  })

async function runningTurn(answers = ANSWERS, codex = codexWithQueue(queuedOf(answers))) {
  const { dir } = await setup(0)
  const transcript = join(tempDir(), 'rollout.jsonl')
  const setLog = (...lines: string[]) => writeFileSync(transcript, lines.join('\n') + '\n')
  setLog(turnStart)
  let at = PRESSED_AT + 1_000
  const runner = fakeRunner(args =>
    args[1] === 'queue' && args.includes('--message')
      ? { code: 0, stdout: 'Queued message q9\n', stderr: '' }
      : { code: 1, stdout: '', stderr: '' },
  )
  const deps = { ...hookDeps(dir, () => at), env: { CODEX_CLI_PATH: codex.cli }, run: runner.exec }
  const hook = (event: string, fields: Partial<HookInput> = {}) =>
    handleHook(input(event, { transcript_path: transcript, turn_id: 't1', ...fields }), deps)
  await hook('UserPromptSubmit', { prompt: 'Build it' })
  await updateState(dir, 's1', s => ({
    ...s,
    sent: answers.map(a => ({
      ...a,
      press: { id: a.row, action: 'answer' as const },
      at: PRESSED_AT,
      pressedAt: PRESSED_AT,
      phase: 'accepted' as const,
    })),
    lastActions: Object.fromEntries(
      answers.map(a => [
        a.row,
        {
          kind: 'handoff' as const,
          action: 'answer',
          text: 'Yes',
          at: PRESSED_AT,
          turnsStarted: 1,
          delivery: { state: 'queued' as const, message: a.text, id: a.deliveryId },
        },
      ]),
    ),
  }))
  const resent = () => runner.calls.filter(c => c.includes('--message')).map(c => c.at(-1))
  const state = () => readState(dir, 's1')
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => at,
    exec: runner.exec,
    tabHtml: '<html></html>',
    fallbackCli: async () => codex.cli,
  })
  const look = async () => {
    const params = { name: 'inbox_view', arguments: {}, _meta: { thread_id: 's1' } }
    await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params })
    await handle.settled()
  }
  const deliveries = async () => {
    const { lastActions } = await state()

    return answers.map(a => lastActions[a.row]?.delivery?.state)
  }

  return {
    dir,
    transcript,
    setLog,
    codex,
    hook,
    look,
    resent,
    state,
    deliveries,
    setNow: (to: number) => void (at = to),
  }
}

const contextOf = (out: Record<string, unknown> | null) =>
  (out?.hookSpecificOutput as { additionalContext: string } | undefined)?.additionalContext ?? ''

test('answers given while a turn runs reach the agent beside its next tool result, once, in the order they were given', async () => {
  const t = await runningTurn()

  const given = contextOf(await t.hook('PostToolUse', { tool_name: 'Bash' }))
  const places = ANSWERS.map(a => given.indexOf(a.text))
  assert.ok(places[0] !== undefined && places[0] >= 0)
  assert.ok(places[1] !== undefined && places[1] > places[0])
  assert.deepEqual(t.codex.left(), [])
  assert.equal(await t.hook('PostToolUse', { tool_name: 'Bash' }), null)
  assert.deepEqual((await t.state()).turn.press, { id: 'i2', action: 'answer' })
  assert.deepEqual(await t.deliveries(), ['queued', 'queued'])

  t.setLog(turnStart, hookText(given))
  await t.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.deepEqual(await t.deliveries(), ['arrived', 'arrived'])
  assert.deepEqual((await t.state()).sent, [])
})

test('two tool calls that end together hand an answer over once', async () => {
  const t = await runningTurn()
  const given = await Promise.all([t.hook('PostToolUse'), t.hook('PostToolUse')])

  assert.equal(given.filter(out => out !== null).length, 1)
})

test('a subagent’s tool call leaves the answer in the queue', async () => {
  const t = await runningTurn()

  assert.equal(await t.hook('PostToolUse', { agent_id: 'a1' }), null)
  assert.deepEqual(t.codex.left(), ['q1', 'q2'])
})

test('an answer Codex already took from its queue is not handed over', async () => {
  const t = await runningTurn(ANSWERS, codexWithQueue(queuedOf(ANSWERS.slice(1))))

  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(!given.includes(ANSWERS[0]?.text ?? ''))
  assert.ok(given.includes(ANSWERS[1]?.text ?? ''))
  assert.deepEqual(
    (await t.state()).handovers?.map(h => h.deliveryId),
    ['d2'],
  )

  t.setLog(turnStart, hookText(given))
  await t.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })
  const mark = waitingOnWrite(t.dir)
  await mark(await t.state())
  assert.equal(existsSync(join(t.dir, 'waiting')), false)
})

test('an answer to an open dialog, and what was sent after it, wait for the turn to end', async () => {
  const question = { id: 'i1', kind: 'question', ask: 'Ship it?', options: [], rec: null }
  const dialog = { callId: 'c1', index: 0, question: 'Ship it?' }
  const item = { ...question, label: null, from: 'record', helps: [], turn: 1, at: 1, dialog }
  const [first, second] = ANSWERS
  assert.ok(first && second)
  const reply = { ...first, text: answerMessage(item as Parameters<typeof answerMessage>[0], 'Yes') }
  const t = await runningTurn([reply, second])

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q1', 'q2'])
})

for (const deletes of ['answers', 'deletes and hangs up'] as const)
  test(`the inbox sends an answer again, once, when its turn ended without it and Codex ${deletes}`, async () => {
    const t = await runningTurn(ANSWERS.slice(0, 1), codexWithQueue(queuedOf(ANSWERS.slice(0, 1)), deletes))
    await t.hook('PostToolUse')
    assert.deepEqual(t.codex.left(), [])

    t.setNow(PRESSED_AT + 5_000)
    await t.look()
    t.setLog(turnStart, interrupt)
    await t.look()
    assert.deepEqual(t.resent(), [])

    t.setNow(PRESSED_AT + 5_000 + QUEUE_START_MS)
    await t.look()
    await t.look()
    assert.deepEqual(t.resent(), [ANSWERS[0]?.text])
    assert.deepEqual(await t.deliveries(), ['queued'])
    assert.deepEqual(
      (await t.state()).sent.map(x => [x.phase, x.queuedId]),
      [['accepted', 'q9']],
    )
  })

test('a lost answer is not sent again once the person has typed something else', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1))
  await t.hook('PostToolUse')

  t.setLog(turnStart, interrupt)
  t.setNow(PRESSED_AT + 60_000)
  await t.hook('UserPromptSubmit', { prompt: 'Leave it', turn_id: 't2' })
  await t.look()

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
})

test('a later answer neither overtakes one whose handover is open nor lets it be sent again', async () => {
  const [first, second] = ANSWERS
  assert.ok(first && second)
  const t = await runningTurn(ANSWERS, codexWithQueue(queuedOf(ANSWERS), 'deletes and hangs up'))
  const { sent } = await t.state()
  await updateState(t.dir, 's1', s => ({ ...s, sent: sent.slice(0, 1) }))
  await t.hook('PostToolUse')
  await updateState(t.dir, 's1', s => ({ ...s, sent }))

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q2'])

  t.setLog(turnStart, interrupt)
  t.setNow(PRESSED_AT + 5_000 + QUEUE_START_MS)
  await t.look()
  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed', 'queued'])
})

test('an answer still in the queue stays claimed while the hook that claimed it can run, then waits as before', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1), codexWithQueue(queuedOf(ANSWERS.slice(0, 1)), 'hangs up'))
  const claims = async () => (await t.state()).handovers?.length
  await t.hook('PostToolUse')
  t.setLog(turnStart, interrupt)

  t.setNow(PRESSED_AT + HOOK_LIMIT_MS)
  await t.hook('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' })
  assert.equal(await claims(), 1)

  t.setNow(PRESSED_AT + 1_000 + HOOK_LIMIT_MS)
  await t.hook('UserPromptSubmit', { prompt: 'And on', turn_id: 't3' })
  assert.equal(await claims(), 0)
  assert.deepEqual(await t.deliveries(), ['queued'])
  assert.deepEqual(t.resent(), [])
})

test('an answer taken for a turn that was already settled reads not confirmed and gives the agent nothing', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1))
  const update = (change: Parameters<typeof updateState>[2]) => updateState(t.dir, 's1', change)
  const host = { now: () => PRESSED_AT + 1_000, read: t.state, update }

  const given = await handOver(
    host,
    't1',
    async () => {
      await update(s => ({ ...s, handovers: [] }))
      return new Map([['q1', 'taken' as const]])
    },
    async () => null,
  )

  assert.equal(given, null)
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
})

test('an answer the person changed in Codex’s queue stays there, with the ones after it', async () => {
  const t = await runningTurn()
  t.codex.edit('q1', 'Re "Ship it?": Yes, ship')

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q1', 'q2'])
  assert.deepEqual((await t.state()).handovers, [])
})

test('answers too long to give together are handed over a tool call apart', async () => {
  const long = ANSWERS.map(a => ({ ...a, text: a.text + 'é'.repeat(2_400) }))
  const t = await runningTurn(long)

  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(given.includes(handedOverTag('d1')))
  assert.ok(!given.includes(handedOverTag('d2')))

  t.setLog(turnStart, hookText(given))
  await t.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.ok(contextOf(await t.hook('PostToolUse')).includes(handedOverTag('d2')))
})

test('an answer Codex cannot account for reads not confirmed after a while and is never sent again', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1), codexWithQueue(queuedOf(ANSWERS.slice(0, 1)), 'refuses'))
  await t.hook('PostToolUse')
  t.setLog(turnStart, interrupt)

  t.setNow(PRESSED_AT + 10_000)
  await t.look()
  assert.deepEqual(await t.deliveries(), ['queued'])

  t.setNow(PRESSED_AT + 3 * QUEUE_LOST_AFTER_MS)
  await t.look()
  await t.look()
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
  assert.deepEqual(t.resent(), [])
})

test('an answer the log holds is not sent again after an interrupt', async () => {
  const t = await runningTurn()
  const given = contextOf(await t.hook('PostToolUse'))

  t.setLog(turnStart, hookText(given), interrupt)
  t.setNow(PRESSED_AT + 60_000)
  await t.hook('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' })

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['arrived', 'arrived'])
})

test('an answer whose handover the log no longer covers reads not confirmed and is not sent again', async () => {
  const t = await runningTurn()
  await t.hook('PostToolUse')

  t.setLog(interrupt)
  t.setNow(PRESSED_AT + 60_000)
  await t.hook('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' })

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed', 'unconfirmed'])
})

test('the folder that starts the hook’s Node exists only while a running turn has an answer to hand over', async () => {
  const t = await runningTurn()
  const mark = waitingOnWrite(t.dir)
  const isMarked = () => existsSync(join(t.dir, 'waiting'))

  await mark(await t.state())
  assert.equal(isMarked(), true)
  await mark({ ...(await t.state()), sessionId: 's2' })
  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(given.includes(handedOverTag('d1')))
  await mark(await t.state())
  assert.equal(isMarked(), true)
  await mark({ ...(await t.state()), sessionId: 's2' })
  assert.equal(isMarked(), false)
})

test('a chat that ended, or stopped without an end, leaves no mark that starts Node', async () => {
  const t = await runningTurn()
  const folder = join(t.dir, 'waiting')
  const mark = waitingOnWrite(t.dir)
  const state = await t.state()

  await mark(state)
  await t.hook('SessionEnd')
  assert.equal(existsSync(folder), false)

  await mark({ ...state, sessionId: 's2' })
  await removeStaleMarks(t.dir)
  assert.equal(existsSync(folder), true)
  const longAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(join(folder, 's2'), longAgo, longAgo)
  await removeStaleMarks(t.dir)
  assert.equal(existsSync(folder), false)
})
