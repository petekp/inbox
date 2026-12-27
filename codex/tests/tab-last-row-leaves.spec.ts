import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { groupTitleText, leaveAfterUndo } from './tab-leave'

test("the tab's last row leaves with its group, and the tab's empty state then shows", async context => {
  const only = item('i1', 'Check the build', 1)
  await leaveAfterUndo(context, { items: [only], dismissed: only }, async leave => {
    assert.equal(groupTitleText(), 'Tasks')
    assert.equal(document.querySelector('.key.undo')?.className, 'key undo', 'Undo fades on its own as its row leaves')
    assert.equal(await leave.isGone(), true, 'the row is still drawn after its leave')
    assert.equal(groupTitleText(), '')
    assert.ok(document.querySelector('.empty') !== null, 'the empty state does not show')
  })
})
