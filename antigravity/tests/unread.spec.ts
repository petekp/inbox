import { expect, test } from 'bun:test'

import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { recorded } from '../../core/runtime/session-presses'
import { NO_HOLDS } from '../../core/view/timing'
import { fakeHostWith } from '../../tests/session-script'
import { LEFT_REASON } from '../src/deliver'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'
import { refusedUnread } from '../src/unread'

async function withAnswerReplacedByHeldReply() {
  let state: AgyState = emptyAgyState('root')
  let clock = 1_000_000
  const { host: fake } = fakeHostWith<AgyState>({
    read: async () => state,
    update: async change => (state = await change(state)),
    exclusive: async fn => ({ acquired: true, value: await fn() }),
  })(async () => null)
  const host = { ...fake, now: () => clock }
  for (const ask of ['Deploy the billing service?', 'Restart the queue workers?'])
    state = recorded(
      ANTIGRAVITY,
      state,
      'record',
      { kind: 'question', ask, options: ['Yes', 'No'] },
      clock,
      TOOL_FIELDS,
      null,
    ).state
  const [deploy, restart] = state.ledger.items.map(i => i.id)
  if (!deploy || !restart) throw new Error('the questions were not recorded')
  await press(host, { action: 'answer', id: deploy, option: 'Yes' }, false, NO_HOLDS)
  await press(host, { action: 'answer', id: restart, option: 'Yes' }, false, NO_HOLDS)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)
  const [message] = state.sent
  if (!message?.deliveryId) throw new Error('the answers were not sent')
  expect(state.sent).toHaveLength(1)
  clock += 1
  await press(host, { action: 'type', id: restart, text: 'No' }, false, NO_HOLDS)

  return {
    ids: [deploy, restart],
    restart,
    current: () => state,
    tick: (ms: number) => (clock += ms),
    settle: () => wakeAfterSettle(host),
    reply: (text: string) => press(host, { action: 'type', id: restart, text }, false, NO_HOLDS),
    close: () =>
      (state = recorded(
        ANTIGRAVITY,
        state,
        'close',
        { id: restart, reason: 'overtaken' },
        clock,
        TOOL_FIELDS,
        null,
      ).state),
    cancel: () => press(host, { action: 'undo', id: restart }, false, NO_HOLDS),
    refuse: (deliveryIds: string[]) => (state = refusedUnread(state, deliveryIds, LEFT_REASON)),
    first: message.deliveryId,
    window: host.settleWindowMs,
  }
}

test('a question opens again when its answer is refused while a later reply is held, and Cancel keeps it open', async () => {
  const w = await withAnswerReplacedByHeldReply()
  w.refuse([w.first])
  expect(w.current().ledger.items.map(i => i.id)).toEqual(w.ids)
  w.tick(1)
  await w.cancel()
  expect(w.current().ledger.items.map(i => i.id)).toEqual(w.ids)
  expect(w.current().lastActions[w.restart]).toMatchObject({
    text: 'Yes',
    delivery: { state: 'failed', reason: LEFT_REASON },
  })
})

test('Cancel on a later reply leaves a question closed that the agent closed after its answer was refused', async () => {
  const w = await withAnswerReplacedByHeldReply()
  w.refuse([w.first])
  w.tick(1)
  await w.cancel()
  w.close()
  w.tick(1)
  await w.reply('Hmm, wait')
  expect(w.current().lastActions[w.restart]?.delivery?.state).toBe('held')
  w.tick(1)
  await w.cancel()
  expect(w.current().ledger.items.map(i => i.id)).not.toContain(w.restart)
})

test('a question opens again when its answer and the later reply are both refused', async () => {
  const w = await withAnswerReplacedByHeldReply()
  w.tick(w.window)
  await w.settle()
  const ids = w.current().sent.flatMap(x => (x.deliveryId ? [x.deliveryId] : []))
  expect(ids).toHaveLength(2)
  w.refuse(ids)
  expect(w.current().ledger.items.map(i => i.id)).toEqual(w.ids)
  expect(w.current().lastActions[w.restart]).toMatchObject({ reply: 'No', delivery: { state: 'failed' } })
})
