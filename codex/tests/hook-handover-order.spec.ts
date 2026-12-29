import assert from 'node:assert/strict'
import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { QUEUE_START_MS } from '../src/handover'
import { updateState } from '../src/state'
import { waitingOnWrite } from '../src/waiting-mark'
import {
  ANSWERS,
  codexWithQueue,
  contextOf,
  interrupt,
  PRESSED_AT,
  queuedOf,
  runningTurn,
  turnEnd,
  turnStart,
} from './handover-fixtures'

const [FIRST, SECOND] = ANSWERS
const YES = { row: 'i1', text: 'Re "Delete it?": Yes', deliveryId: 'd1', queuedId: 'q1' }
const NO = { row: 'i1', text: 'Re "Delete it?": No, keep it', deliveryId: 'd2', queuedId: 'q2' }
const RETRIED_AT = PRESSED_AT + 60_000

for (const phase of ['uncertain', 'attempting'] as const)
  test(`an answer waits in the queue while the sending of the one before it is ${phase}`, async () => {
    const t = await runningTurn(ANSWERS, codexWithQueue(queuedOf(ANSWERS.slice(1))))
    await updateState(t.dir, 's1', s => ({
      ...s,
      sent: s.sent.map(x => (x.deliveryId === 'd1' ? { ...x, phase, queuedId: null } : x)),
    }))

    assert.equal(await t.hook('PostToolUse'), null)
    assert.deepEqual(t.codex.left(), ['q2'])
  })

test('an answer waits behind a message typed into the queue before it, and is handed over once that is gone', async () => {
  const typed = { id: 'typed', text: 'Go ahead and ship' }
  const answers = ANSWERS.slice(0, 1)
  const t = await runningTurn(answers, codexWithQueue([typed, ...queuedOf(answers)]))

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['typed', 'q1'])
  assert.deepEqual(await t.deliveries(), ['queued'])

  t.codex.put(queuedOf(answers))
  t.setNow(RETRIED_AT)
  assert.ok(contextOf(await t.hook('PostToolUse')).includes(FIRST?.text ?? ''))
})

test('of two answers with a typed message between them, only the first is handed over', async () => {
  const [first, second] = queuedOf(ANSWERS)
  assert.ok(first && second)
  const t = await runningTurn(ANSWERS, codexWithQueue([first, { id: 'typed', text: 'Wait' }, second]))

  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(given.includes(first.text))
  assert.ok(!given.includes(second.text))
  assert.deepEqual(t.codex.left(), ['typed', 'q2'])
})

test('a lost answer reads not confirmed, and is not sent again, when a message typed after it waits in the queue', async () => {
  const answers = ANSWERS.slice(0, 1)
  const t = await runningTurn(
    answers,
    codexWithQueue([...queuedOf(answers), { id: 'typed', text: 'Ignore my answer' }]),
  )
  await t.hook('PostToolUse')
  t.setLog(turnStart, turnEnd)
  t.setNow(PRESSED_AT + 5_000 + QUEUE_START_MS)
  await t.look()

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
})

test('answers stay queued when Codex does not say what its queue holds, and arrive as its own messages', async () => {
  const t = await runningTurn(ANSWERS, codexWithQueue(queuedOf(ANSWERS), 'refuses'))
  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual((await t.state()).handovers, [])

  t.setLog(turnStart, turnEnd)
  t.setNow(PRESSED_AT + 5_000)
  await t.hook('Stop')
  await t.hook('UserPromptSubmit', { prompt: FIRST?.text, turn_id: 't2' })
  assert.deepEqual(await t.deliveries(), ['arrived', 'queued'])

  await t.hook('Stop', { turn_id: 't2' })
  await t.hook('UserPromptSubmit', { prompt: SECOND?.text, turn_id: 't3' })
  assert.deepEqual(await t.deliveries(), ['arrived', 'arrived'])
})

test('another chat’s tool call leaves the old mark of a chat whose answer still waits', async () => {
  const t = await runningTurn()
  const folder = join(t.dir, 'waiting')
  await waitingOnWrite(t.dir)(await t.state())
  const longAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(join(folder, 's1'), longAgo, longAgo)

  await t.hook('PostToolUse', { session_id: 's2' })
  assert.equal(existsSync(join(folder, 's1')), true)

  await updateState(t.dir, 's1', s => ({ ...s, sent: [] }))
  utimesSync(join(folder, 's1'), longAgo, longAgo)
  await t.hook('PostToolUse', { session_id: 's2' })
  assert.equal(existsSync(folder), false)
})

test('an answer lost to a stop reads not confirmed and is not sent again, since a newer message would reach the agent first', async () => {
  const t = await runningTurn(ANSWERS.slice(0, 1))
  await t.hook('PostToolUse')
  t.setLog(turnStart, interrupt)
  t.setNow(PRESSED_AT + 5_000 + QUEUE_START_MS)
  await t.look()

  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['unconfirmed'])
})

test('an answer waits while the reply that changes it can still be cancelled, and both are handed over in order once it is sent', async () => {
  const t = await runningTurn([YES, NO])
  const sent = await t.state()
  t.codex.put(queuedOf([YES]))
  await updateState(t.dir, 's1', s => {
    const last = s.lastActions.i1
    assert.ok(last)
    const delivery = { state: 'held' as const, message: NO.text, until: PRESSED_AT + 10_000, by: null }

    return { ...s, sent: s.sent.slice(0, 1), lastActions: { i1: { ...last, delivery } } }
  })

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q1'])

  t.codex.put(queuedOf([YES, NO]))
  await updateState(t.dir, 's1', s => ({ ...s, sent: sent.sent, lastActions: sent.lastActions }))
  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(given.includes(YES.text))
  assert.ok(given.indexOf(YES.text) < given.indexOf(NO.text))
})

for (const phase of ['uncertain', 'attempting'] as const)
  test(`an answer waits while the sending of the reply that changes it is ${phase}`, async () => {
    const t = await runningTurn([YES, NO], codexWithQueue(queuedOf([YES])))
    await updateState(t.dir, 's1', s => ({
      ...s,
      sent: s.sent.map(x => (x.deliveryId === 'd2' ? { ...x, phase, queuedId: null } : x)),
    }))
    t.setNow(RETRIED_AT)

    assert.equal(await t.hook('PostToolUse'), null)
    assert.deepEqual(t.codex.left(), ['q1'])
  })

test('an answer stays in the queue when a typed message stands between it and the reply that changes it', async () => {
  const [yes, no] = queuedOf([YES, NO])
  assert.ok(yes && no)
  const t = await runningTurn([YES, NO], codexWithQueue([yes, { id: 'typed', text: 'Wait' }, no]))

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q1', 'typed', 'q2'])
})

test('an answer is not handed over when Codex does not say whether it gave the reply that changes it', async () => {
  const t = await runningTurn([YES, NO], codexWithQueue(queuedOf([YES, NO]), 'hangs up on the second'))

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q2'])
})

test('the person’s words come after what Inbox says of its rows', async () => {
  const t = await runningTurn([YES, NO])
  await updateState(t.dir, 's1', s => ({
    ...s,
    ledger: {
      ...s.ledger,
      closed: [{ id: 'i1', kind: 'question', ask: 'Delete it?', how: 'answered', outcome: 'Yes', at: PRESSED_AT }],
    },
  }))

  const given = contextOf(await t.hook('PostToolUse'))
  assert.ok(given.includes('"Delete it?" → Yes'))
  assert.ok(given.lastIndexOf('"Delete it?" → Yes') < given.indexOf(NO.text))
})
