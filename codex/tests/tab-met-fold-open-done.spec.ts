import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import {
  demoOverview,
  finished,
  goalOf,
  holds,
  HOUR,
  movedEl,
  openStatus,
  setOverview,
  withSecondUnderFade,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("shutting a met goal's milestones fades a done milestone's open fold with the milestone and closes its space after", async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    setOverview(state, {
      ...overview,
      lastLookAt: now,
      goal: overview.goal ? { ...overview.goal, metAt: now - HOUR } : null,
      subjects: overview.subjects.map(s => finished(s.id, s.name, now - 2 * HOUR)),
      children: [],
      askSubjects: {},
      milestones: overview.milestones.map(m => ({
        ...m,
        status: 'done',
        changedAt: now - 2 * HOUR,
        closedAt: now - 2 * HOUR,
      })),
    })
    const goal = goalOf(state)
    const metFold = goal.milestonesFold
    const done = goal.milestones.find(m => m.id === 'm1')
    if (!metFold || !done?.foldId) throw new Error('the goal is not met with a folded done milestone')
    await openStatus({ statusUnfolded: [metFold.id, done.foldId] }, settle, after)
    const holdsFinished = holds('s4')
    assert.equal(holdsFinished(movedEl('goal-m1')), true, "the done milestone's open fold is not drawn in its line")

    fades.length = 0
    moves.length = 0
    document.querySelector<HTMLElement>('.milestones-fold button')?.click()
    await settle()
    assert.ok(
      fades.some(f => f.to === 0 && f.delay === 0 && holdsFinished(f.el)),
      "the done milestone's fold rows do not fade with it",
    )
    const shrink = moves.find(m => m.heights.at(-1) === 0 && holdsFinished(movedEl(m.key)))
    assert.equal(shrink?.delay, LEAVE_FADE_MS, "the fold's space does not close once its rows have faded")
  }, context)
})
