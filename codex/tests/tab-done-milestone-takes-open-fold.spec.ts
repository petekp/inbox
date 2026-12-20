import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SUBJECTS_ATTRIBUTE } from '../src/tab-shown'
import {
  demoOverview,
  doneFoldOf,
  finished,
  HOUR,
  milestoneOf,
  movedEl,
  openStatus,
  setOverview,
  withSecondUnderFade,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("a done milestone that takes the fold of its open 'N done' row draws the list once, growing it in", async context => {
  await inTab(async ({ state, settle, after, moves }) => {
    const now = Date.now()
    const fadeOverview = withSecondUnderFade(demoOverview(now), now)
    const overview = {
      ...fadeOverview,
      subjects: [...fadeOverview.subjects, finished('s13', 'Fade timing', now - 3 * HOUR)],
      serves: { ...fadeOverview.serves, s13: 'm1' },
    }
    setOverview(state, { ...overview, lastLookAt: now - HOUR })
    const fold = doneFoldOf(state, 'm1')
    const reread = await openStatus({ statusUnfolded: [fold.id] }, settle, after)
    const finishedRows = () => document.querySelectorAll(`[${SUBJECTS_ATTRIBUTE}="s12"]`).length
    assert.equal(finishedRows(), 1, "the open 'N done' row does not list the finished row")

    moves.length = 0
    setOverview(state, { ...overview, lastLookAt: now })
    assert.equal(milestoneOf(state, 'm1').foldId, fold.id, 'the milestone does not take the fold')
    await reread()

    const list = `closed-status-${fold.id}`
    assert.equal(document.querySelectorAll(`[data-motion="${list}"]`).length, 1, "the fold's list is drawn twice")
    assert.equal(movedEl('goal-m1')?.contains(movedEl(list)), true, "the milestone does not draw the fold's list")
    assert.ok(
      moves.some(m => m.key === list && m.heights[0] === 0),
      "the milestone's list shows at full height while the row's list leaves",
    )
  }, context)
})
