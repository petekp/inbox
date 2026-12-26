import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo } from './tab-leave'

test("the tab's last row leaves with no empty note for its group, and the tab's empty state then shows", async context => {
  const only = item('i1', 'Check the build', 1)
  await leaveAfterUndo(context, { items: [only], dismissed: only }, async leave => {
    const notes = [...document.querySelectorAll('.group-empty')].map(el => el.textContent)
    assert.deepEqual(notes, ['No open questions'])
    assert.equal(await leave.isGone(), true, 'the row is still drawn after its leave')
    assert.ok(document.querySelector('.empty') !== null, 'the empty state does not show')
  })
})
