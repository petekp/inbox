import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  doneFoldOf,
  milestoneOf,
  openStatus,
  parentName,
  subjectRow,
  withFinishedUnderPinch,
} from './done-fold-fixture'
import { inTab } from './tab-harness'

test("with reduced motion, folding a milestone drops its open done fold's rows in the same draw, and unfolding shows them in one", async context => {
  await inTab(async ({ state, settle, after, reduceMotion }) => {
    reduceMotion()
    withFinishedUnderPinch(state, Date.now())
    const milestone = milestoneOf(state, 'm2')
    await openStatus({ statusUnfolded: [doneFoldOf(state, 'm2').id] }, settle, after)

    parentName(milestone.name)?.click()
    await settle()
    assert.equal(subjectRow('s9') === null, true, "the done fold's rows stay drawn after the milestone folds")

    parentName(milestone.name)?.click()
    await settle()
    assert.equal(subjectRow('s9') === null, false, "the done fold's rows are not drawn once the milestone unfolds")
  }, context)
})
