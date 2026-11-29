import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo, assertWaitsForLeave } from './tab-fold-leave'

test("an open Closed fold's list that the leave brings in grows in once the leaving row has faded", async context => {
  const [kept, dismissed] = [item('i1', 'Check the build', 1), item('i2', 'Tag the release', 2)]
  await leaveAfterUndo(context, { items: [kept, dismissed], dismissed, isUnfolded: true }, async leave => {
    assert.ok(document.querySelector('[data-motion="closed-task"]') !== null, 'the open fold lists nothing')
    assertWaitsForLeave(leave, 'closed-task')
  })
})
