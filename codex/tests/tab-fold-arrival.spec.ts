import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo, fold, assertWaitsForLeave, assertFoldFadesIn } from './tab-fold-leave'

test('a dismissed row that leaves when its Undo ends counts in its Closed fold from the draw its leave starts, and the fold and the empty note grow in together once its content has faded', async context => {
  const only = item('i1', 'Check the build', 1)
  await leaveAfterUndo(context, { items: [only], dismissed: only }, async leave => {
    assert.equal(
      fold()?.textContent?.trim(),
      '1 closed',
      'the fold does not count the row in the draw its leave starts',
    )
    assert.ok(
      document.querySelector('.group-empty') !== null,
      'the empty note does not come in the draw the leave starts',
    )
    assertWaitsForLeave(leave, 'end-task')
    assertFoldFadesIn(leave)
    assert.equal(await leave.isGone(), true, 'the row is still drawn after its leave')
    assert.equal(fold()?.textContent?.trim(), '1 closed')
  })
})
