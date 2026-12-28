import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'

import { AWAY_MS } from '../../core/domain/presence'
import { BLOCKED_PR, FIX_REF } from '../../tests/session-helpers'
import { createInbox } from '../src/host'
import { updateState } from '../src/state'
import { call, deps, endWorld, makeCtx, pi, prompt, settle, startWorld, w } from './host-harness'

setDefaultTimeout(60_000)
beforeEach(startWorld)
afterEach(endWorld)

test('a panel left open on the Status stops reading an open PR after 4 hours with nothing typed or pressed, and reads again once the person is back', async () => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await updateState(w.dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: BLOCKED_PR } },
  }))
  const readsAfter = async (ms: number) => {
    w.clock += ms
    const before = w.execCalls.length
    inbox.fetchPrsWhenDue(makeCtx(), 'overview')
    await settle()
    return w.execCalls.slice(before).filter(c => c.args[1] === 'graphql').length
  }
  const type = (text: string) => call('input', { type: 'input', text, source: 'interactive' })

  await type('what is left?')
  expect(await readsAfter(130_000)).toBe(1)
  expect(await readsAfter(130_000)).toBe(1)
  expect(await readsAfter(AWAY_MS)).toBe(0)
  await type('is it in?')
  expect(await readsAfter(1_000)).toBe(1)
})
