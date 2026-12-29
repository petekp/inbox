import assert from 'node:assert/strict'
import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { answerMessage } from '../src/dialog-reply'
import { handOver, HOOK_LIMIT_MS, QUEUE_RETRY_MS, QUEUE_START_MS } from '../src/handover'
import { QUEUE_LOST_AFTER_MS } from '../src/rollout-arrivals'
import { updateState } from '../src/state'
import { handedOverTag } from '../src/texts'
import { removeStaleMarks, waitingOnWrite } from '../src/waiting-mark'
import {
  ANSWERS,
  codexWithQueue,
  contextOf,
  hookText,
  PRESSED_AT,
  queuedOf,
  runningTurn,
  turnEnd,
  turnStart,
} from './handover-fixtures'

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

test('an answer Codex already took from its queue is not handed over, and the next one follows at a later tool call', async () => {
  const t = await runningTurn(ANSWERS, codexWithQueue(queuedOf(ANSWERS.slice(1))))
  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q2'])

  t.setNow(PRESSED_AT + 1_000 + QUEUE_RETRY_MS)
  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(!given.includes(ANSWERS[0]?.text ?? ''))
  assert.ok(given.includes(ANSWERS[1]?.text ?? ''))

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
    t.setLog(turnStart, turnEnd)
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

  t.setLog(turnStart, turnEnd)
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

  t.setLog(turnStart, turnEnd)
  t.setNow(PRESSED_AT + 5_000 + QUEUE_START_MS)
  await t.look()
  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed', 'queued'])
})

test('an answer still in the queue stays claimed while the hook that claimed it can run, then waits as before', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1), codexWithQueue(queuedOf(ANSWERS.slice(0, 1)), 'hangs up'))
  const claims = async () => (await t.state()).handovers?.length
  await t.hook('PostToolUse')
  t.setLog(turnStart, turnEnd)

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
  t.setLog(turnStart, turnEnd)

  t.setNow(PRESSED_AT + 10_000)
  await t.look()
  assert.deepEqual(await t.deliveries(), ['queued'])

  t.setNow(PRESSED_AT + 3 * QUEUE_LOST_AFTER_MS)
  await t.look()
  await t.look()
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
  assert.deepEqual(t.resent(), [])
})

test('an answer the log holds is not sent again after the turn', async () => {
  const t = await runningTurn()
  const given = contextOf(await t.hook('PostToolUse'))

  t.setLog(turnStart, hookText(given), turnEnd)
  t.setNow(PRESSED_AT + 60_000)
  await t.hook('UserPromptSubmit', { prompt: 'Go on', turn_id: 't2' })

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['arrived', 'arrived'])
})

test('an answer whose handover the log no longer covers reads not confirmed and is not sent again', async () => {
  const t = await runningTurn()
  await t.hook('PostToolUse')

  t.setLog(turnEnd)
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
