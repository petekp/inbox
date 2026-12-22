import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  demoOverview,
  withSecondUnderFade,
  holds,
  milestoneOf,
  movedEl,
  openStatus,
  setOverview,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("a done milestone that takes its fold keeps its line's element, and its work rows fade out", async context => {
  await inTab(async ({ state, settle, after, fades }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    setOverview(state, { ...overview, lastLookAt: now - 60 * 60_000 })
    assert.equal(milestoneOf(state, 'm1').foldId, null)
    const reread = await openStatus({}, settle, after)
    const line = movedEl('goal-m1')
    assert.equal(line === null, false, 'the milestone has no line')

    fades.length = 0
    setOverview(state, { ...overview, lastLookAt: now })
    assert.equal(milestoneOf(state, 'm1').foldId === null, false, 'the milestone does not take its fold')
    await reread()
    assert.equal(movedEl('goal-m1') === line, true, "the milestone's line is drawn on a new element")
    assert.ok(
      fades.some(f => f.to === 0 && holds('s12')(f.el)),
      "the milestone's work rows do not fade out",
    )
  }, context)
})
