import assert from 'node:assert/strict'
import { test } from 'node:test'

import { makeTabViews, OUT_OF_VIEW } from '../src/tab-views'
import type { TabInView } from '../src/tab-views'

const APP = { pid: 635, asn: 'ASN:0x0-0x33033' }
const COVERED = { tabInViewAt: 0, tabCoveredApp: APP }

function tab(saved: TabInView, isBehind: boolean) {
  const clock = { at: 100_000 }
  const reads = { count: 0 }
  const host = {
    covered: async () => (isBehind ? APP : null),
    isBehind: async () => {
      reads.count += 1
      return isBehind
    },
  }

  return {
    clock,
    reads,
    ...makeTabViews(
      () => clock.at,
      host,
      async () => saved,
    ),
  }
}

test('a server that starts while the window is covered goes on from what the last one saved', async () => {
  for (const [saved, isBehind, expected] of [
    [COVERED, true, COVERED],
    [COVERED, false, OUT_OF_VIEW],
    [{ tabInViewAt: 99_000, tabCoveredApp: null }, true, COVERED],
    [OUT_OF_VIEW, true, OUT_OF_VIEW],
  ] as const) {
    const t = tab(saved, isBehind)
    await t.heard('s1', false)
    assert.deepEqual(t.lastOf('s1'), expected)
  }
})

test('the covered tabs of several chats share one read of the front app', async () => {
  const t = tab(COVERED, true)
  const ids = ['s1', 's2', 's3']
  await Promise.all(ids.map(id => t.heard(id, false)))
  assert.equal(t.reads.count, 1)

  t.clock.at += 4_000
  await Promise.all(ids.map(id => t.heard(id, false)))
  assert.equal(t.reads.count, 2)
})
