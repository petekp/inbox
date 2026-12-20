import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import {
  doneFoldOf,
  holds,
  milestoneOf,
  openStatus,
  parentName,
  subjectRow,
  waitOut,
  withFinishedUnderPinch,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("unfolding a milestone while its open done fold fades out fades the fold's rows back in with its line, and they stay drawn", async context => {
  await inTab(async ({ state, settle, after, fades }) => {
    withFinishedUnderPinch(state, Date.now())
    const milestone = milestoneOf(state, 'm2')
    const fold = doneFoldOf(state, 'm2')
    await openStatus({ statusUnfolded: [fold.id] }, settle, after)
    const holdsFinished = holds('s9')

    parentName(milestone.name)?.click()
    await settle()
    await after(60)
    fades.length = 0
    parentName(milestone.name)?.click()
    await settle()
    assert.ok(
      fades.some(f => f.to === 1 && f.from > 0 && f.el.dataset.motion === `goal-${fold.id}` && holdsFinished(f.el)),
      "the done fold's rows do not fade back from where they are",
    )
    assert.equal(subjectRow('s9')?.closest('[inert]') === null, true, "the done fold's rows stay out of reach")

    await waitOut(after, ROW_STATE_MS.leaving)
    assert.equal(subjectRow('s9') === null, false, "the done fold's rows leave though the milestone unfolded")
  }, context)
})
