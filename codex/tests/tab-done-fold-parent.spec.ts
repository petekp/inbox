import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import {
  doneFoldOf,
  holds,
  milestoneOf,
  movedEl,
  openStatus,
  parentName,
  subjectRow,
  waitOut,
  withFinishedUnderPinch,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("folding a milestone fades its open done fold's rows with the fold's line and closes their space after, and unfolding opens the space before they fade in", async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    withFinishedUnderPinch(state, Date.now())
    const milestone = milestoneOf(state, 'm2')
    await openStatus({ statusUnfolded: [doneFoldOf(state, 'm2').id] }, settle, after)
    const holdsFinished = holds('s9')
    assert.equal(subjectRow('s9') === null, false, 'the open done fold does not list its rows')

    fades.length = 0
    moves.length = 0
    parentName(milestone.name)?.click()
    await settle()
    assert.ok(
      fades.some(f => f.to === 0 && f.delay === 0 && holdsFinished(f.el)),
      "the done fold's rows do not fade out with the milestone's rows",
    )
    const shrink = moves.find(m => m.heights.at(-1) === 0 && holdsFinished(movedEl(m.key)))
    assert.equal(shrink?.delay, LEAVE_FADE_MS, "the done fold's space does not close once its rows have faded")
    await waitOut(after, ROW_STATE_MS.leaving)
    assert.equal(subjectRow('s9') === null, true, "the done fold's rows stay drawn after the fold's line has left")

    fades.length = 0
    moves.length = 0
    parentName(milestone.name)?.click()
    await settle()
    const grow = moves.find(m => m.heights[0] === 0 && holdsFinished(movedEl(m.key)))
    assert.ok(grow !== undefined, "the done fold's rows show before their space opens")
    const fadeIn = fades.find(f => f.from === 0 && f.to === 1 && holdsFinished(f.el))
    assert.ok(fadeIn !== undefined, "the done fold's rows do not fade in")
    assert.ok(fadeIn.delay > 0, "the done fold's rows fade in before their space has opened")
  }, context)
})
