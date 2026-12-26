import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo, assertWaitsForLeave } from './tab-leave'

const only = item('i1', 'Check the build', 1)

test("a dismissed row that leaves when its Undo ends brings in its group's empty note, which grows in once the row's content has faded", async context => {
  const question = { ...item('i2', 'Keep the old format?', 1), kind: 'question' as const, options: ['Yes', 'No'] }
  await leaveAfterUndo(context, { items: [question, only], dismissed: only }, async leave => {
    assert.ok(
      document.querySelector('.group-empty') !== null,
      'the empty note does not come in the draw the leave starts',
    )
    assertWaitsForLeave(leave, 'end-task')
    assert.equal(await leave.isGone(), true, 'the row is still drawn after its leave')
  })
})
