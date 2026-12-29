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

test('Cancel opens a question again when its answer was refused while a later reply was held', async () => {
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

  state = refusedUnread(state, [message.deliveryId], LEFT_REASON)
  clock += 1
  await press(host, { action: 'undo', id: restart }, false, NO_HOLDS)

  expect(state.ledger.items.map(i => i.id)).toEqual([deploy, restart])
  expect(state.lastActions[restart]).toMatchObject({ text: 'Yes', delivery: { state: 'failed', reason: LEFT_REASON } })
})
