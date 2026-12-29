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
