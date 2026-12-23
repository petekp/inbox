import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, finished, goalOf, HOUR, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('the tab reports as on screen each subject a finished-work line names, and each milestone line', async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    const overview = demoOverview(now)
    const more = ['s21', 's22', 's23', 's24'].map((id, n) => finished(id, `Piece ${n}`, now - (n + 2) * HOUR))
    setOverview(state, {
      ...overview,
      lastLookAt: now - 60 * HOUR,
      subjects: [...overview.subjects, ...more],
      serves: { ...overview.serves, s21: 'm2', s22: 'm2', s23: 'm2', s24: 'm2' },
    })
    await openStatus({}, settle, after)

    assert.equal(document.querySelector('[data-work="s23 s24"]')?.textContent?.includes('Done: Piece 2, Piece 3'), true)
    const milestoneIds = goalOf(state).milestones.map(m => m.id)
    assert.ok(milestoneIds.length > 0)
    assert.deepEqual(
      milestoneIds.filter(id => !document.querySelector(`[data-work~="${id}"]`)),
      [],
    )
  }, context)
})
