import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { assertWaitsForLeave, groupTitleText, leaveAfterUndo } from './tab-leave'

test("a group's last row takes the group with it once its content has faded, and the other group stays", async context => {
  const task = item('i1', 'Check the build', 1)
  const question = { ...item('i2', 'Keep the old format?', 1), kind: 'question' as const, options: ['Yes', 'No'] }
  await leaveAfterUndo(context, { items: [question, task], dismissed: task }, async leave => {
    assertWaitsForLeave(leave, 'rows-task')
    assert.equal(await leave.isGone(), true, 'the row is still drawn after its leave')
    assert.equal(groupTitleText(), 'Questions')
  })
})
