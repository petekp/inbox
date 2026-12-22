import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo, fold, assertWaitsForLeave } from './tab-fold-leave'

test("an open Closed fold's list that gains the leaving row grows once the row has faded", async context => {
  const [kept, dismissed, earlier] = [
    item('i1', 'Check the build', 1),
    item('i2', 'Tag the release', 2),
    item('i0', 'Read the log', 0),
  ]
  await leaveAfterUndo(
    context,
    { items: [kept, dismissed], dismissed, closedBefore: [earlier], isUnfolded: true },
    async leave => {
      assert.equal(fold()?.textContent?.trim(), '2 closed')
      assertWaitsForLeave(leave, 'closed-task')
      assertWaitsForLeave(leave, 'fold-line-i2')
    },
  )
})
