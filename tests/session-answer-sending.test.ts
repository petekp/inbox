import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { NO_HOLDS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

const QUESTION = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }

test('an answer stays in its place while its send runs after Undo ends', async () => {
  let clock = 1_000_000
  const drawn: (string | null | undefined)[] = []
  const scripted = fakeHost(async () => null).host
  const holds = { ...NO_HOLDS, shownSince: clock }
  const deliveryShown = async () => {
    const [row] = sessionView(await scripted.read(), clock, 5_000, holds).needsYou.questions
    return row?.state.is === 'settled' ? row.state.delivery : undefined
  }
  const host = {
    ...scripted,
    now: () => clock,
    settleWindowMs: 5_000,
    deliver: async () => {
      clock += 700
      drawn.push(await deliveryShown())
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', QUESTION, clock, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]?.id
  if (!id) throw new Error('the question was not recorded')
  await press(host, { action: 'answer', id, option: 'Redis' }, false, holds)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(drawn).toEqual(['sending'])
})
