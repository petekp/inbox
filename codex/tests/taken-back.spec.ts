import assert from 'node:assert/strict'
import { test } from 'node:test'

import { viewOf } from '../src/core'
import { answerMessage } from '../src/dialog-reply'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { updateState } from '../src/state'
import { TAKE_LIMIT_MS } from '../src/taken-back'
import { ANSWERS, codexWithQueue, interrupt, PRESSED_AT, queuedOf, runningTurn, turnStart } from './handover-fixtures'

const YES = { row: 'i1', text: 'Re "Ship it?": Yes', deliveryId: 'd1', queuedId: 'q1' }
const CHANGED_AT = PRESSED_AT + 20_000
const SENT_AT = CHANGED_AT + SETTLE_WINDOW_MS + 1
const NOTE = /Your earlier reply may already have reached the agent/

const rowOf = async (t: Awaited<ReturnType<typeof runningTurn>>, now: number) =>
  JSON.stringify(viewOf(await t.state(), now))

async function changedReply(answers = [YES], codex = codexWithQueue(queuedOf(answers))) {
  const t = await runningTurn(answers, codex)
  t.setNow(CHANGED_AT)
  await t.press({ action: 'type', id: 'i1', text: 'No' })

  return t
}

test('a changed reply takes the earlier one out of the queue while it can still be cancelled', async () => {
  const t = await changedReply()

  assert.deepEqual(t.codex.left(), [])
  assert.deepEqual(t.resent(), [])
  assert.deepEqual(await t.deliveries(), ['held'])
  assert.doesNotMatch(await rowOf(t, CHANGED_AT), NOTE)
})

test('the changed reply goes to the agent in one message, after the earlier one', async () => {
  const t = await changedReply()
  t.setNow(SENT_AT)
  await t.look()

  const [message, ...others] = t.resent()
  assert.deepEqual(others, [])
  assert.ok(message?.startsWith(YES.text + '\n'))
  assert.match(message ?? '', /No$/)
  assert.deepEqual((await t.state()).takenBack, [])
  assert.equal((await t.state()).sent.length, 1)

  await t.hook('Stop')
  await t.hook('UserPromptSubmit', { prompt: message, turn_id: 't2' })
  assert.deepEqual(await t.deliveries(), ['arrived'])
})

test('Cancel puts the earlier reply back in the queue', async () => {
  const t = await changedReply()
  await t.press({ action: 'undo', id: 'i1' })

  assert.deepEqual(t.resent(), [YES.text])
  assert.deepEqual(await t.deliveries(), ['queued'])
  assert.deepEqual((await t.state()).takenBack, [])
})

for (const [name, codexAfter, log] of [
  ['another message waits in the queue', [{ id: 'typed', text: 'Wait' }], [turnStart]],
  ['the person stopped the turn', [], [turnStart, interrupt]],
] as const)
  test(`after Cancel the earlier reply reads not confirmed and is not sent when ${name}`, async () => {
    const t = await changedReply()
    t.codex.put([...codexAfter])
    t.setLog(...log)
    await t.press({ action: 'undo', id: 'i1' })

    assert.deepEqual(t.resent(), [])
    assert.deepEqual(await t.deliveries(), ['unconfirmed'])
  })

for (const [name, codex] of [
  ['Codex does not say what its queue holds', () => codexWithQueue(queuedOf([YES]), 'refuses')],
  ['the earlier reply already left the queue', () => codexWithQueue([])],
  ['the person changed its text in the queue', () => codexWithQueue([{ id: 'q1', text: 'Maybe' }])],
] as const)
  test(`the row says the earlier reply may have reached the agent when ${name}`, async () => {
    const t = await changedReply([YES], codex())
    assert.match(await rowOf(t, CHANGED_AT), NOTE)

    t.setNow(SENT_AT)
    await t.look()
    assert.equal(t.resent().length, 1)
    assert.ok(!t.resent()[0]?.includes(YES.text))
  })

test('a reply to one row of a joined message takes the whole message out, and it goes with the reply', async () => {
  const text = [YES.text, ANSWERS[1]?.text].join('\n')
  const joined = { ...YES, text }
  const t = await runningTurn([joined])
  await updateState(t.dir, 's1', s => {
    const first = s.lastActions.i1
    const item = s.ledger.items[0]
    assert.ok(first && item)
    const second = { ...item, id: 'i2', ask: 'Which port?', options: ['4000', '5000'] }

    return {
      ...s,
      ledger: { ...s.ledger, items: [item, second] },
      lastActions: { ...s.lastActions, i2: { ...first, text: '4000' } },
    }
  })
  t.setNow(CHANGED_AT)
  await t.press({ action: 'type', id: 'i2', text: '5000' })
  assert.deepEqual(t.codex.left(), [])

  t.setNow(SENT_AT)
  await t.look()
  const [message, ...others] = t.resent()
  assert.deepEqual(others, [])
  assert.ok(message?.startsWith(text + '\n'))
  const { lastActions } = await t.state()
  assert.deepEqual([lastActions.i1?.delivery?.state, lastActions.i2?.delivery?.state], ['queued', 'queued'])

  await t.hook('Stop')
  await t.hook('UserPromptSubmit', { prompt: message, turn_id: 't2' })
  const arrived = (await t.state()).lastActions
  assert.deepEqual([arrived.i1?.delivery?.state, arrived.i2?.delivery?.state], ['arrived', 'arrived'])
})

test('a reply to an open dialog goes alone, in place of the earlier one', async () => {
  const question = { id: 'i1', kind: 'question', ask: 'Ship it?', options: [], rec: null }
  const dialog = { callId: 'c1', index: 0, question: 'Ship it?' }
  const item = { ...question, label: null, from: 'record', helps: [], turn: 1, at: 1, dialog }
  const reply = { ...YES, text: answerMessage(item as Parameters<typeof answerMessage>[0], 'Yes') }
  const t = await changedReply([reply])
  t.setNow(SENT_AT)
  await t.look()

  assert.equal(t.resent().length, 1)
  assert.ok(!t.resent()[0]?.includes(reply.text))
})

test('an earlier reply never comes back when the reply that changes it could not be sent', async () => {
  const t = await changedReply()
  await updateState(t.dir, 's1', s => {
    const last = s.lastActions.i1
    assert.ok(last)
    const delivery = { state: 'failed' as const, reason: 'no such chat' }

    return { ...s, lastActions: { i1: { ...last, delivery } } }
  })
  await t.look()

  assert.deepEqual(t.resent(), [])
  assert.deepEqual((await t.state()).takenBack, [])
})

test('the row says the earlier reply may have reached the agent when a tool call has just handed it over', async () => {
  const t = await runningTurn([YES])
  await t.hook('PostToolUse')
  t.setNow(CHANGED_AT)
  await t.press({ action: 'type', id: 'i1', text: 'No' })

  assert.match(await rowOf(t, CHANGED_AT), NOTE)
})

test('a tool call hands over no earlier reply while the reply that changes it can be cancelled', async () => {
  const t = await runningTurn([YES], codexWithQueue(queuedOf([YES])))
  t.setNow(CHANGED_AT)
  await t.press({ action: 'type', id: 'i1', text: 'No' })
  t.codex.put(queuedOf([YES]))

  assert.equal(await t.hook('PostToolUse'), null)
  assert.deepEqual(t.codex.left(), ['q1'])
})

test('another server finishes taking a reply back only once the first has had time to', async () => {
  const t = await changedReply()
  t.codex.put(queuedOf([YES]))
  await updateState(t.dir, 's1', s => ({
    ...s,
    sent: s.takenBack?.map(r => r.sent) ?? [],
    takenBack: s.takenBack?.map(r => ({ ...r, state: 'taking' as const, owner: 'another server' })),
  }))
  await t.look()
  assert.deepEqual(t.codex.left(), ['q1'])

  await updateState(t.dir, 's1', s => ({
    ...s,
    takenBack: s.takenBack?.map(r => ({ ...r, at: CHANGED_AT - TAKE_LIMIT_MS })),
  }))
  await t.look()
  assert.deepEqual(t.codex.left(), [])
})
