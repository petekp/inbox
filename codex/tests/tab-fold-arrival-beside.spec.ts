import assert from 'node:assert/strict'
import { test } from 'node:test'
import { item } from './tab-harness'
import { leaveAfterUndo, fold, assertWaitsForLeave, assertFoldFadesIn } from './tab-fold-leave'

test('a Closed fold that arrives while another row stays in its group grows in once the leaving row has faded, and a Closed list the person opens while a row still fades out grows once that row has faded', async context => {
  const [kept, dismissed] = [item('i1', 'Check the build', 1), item('i2', 'Tag the release', 2)]
  await leaveAfterUndo(context, { items: [kept, dismissed], dismissed }, async leave => {
    assert.equal(fold()?.textContent?.trim(), '1 closed')
    const taskEmpty = document.querySelector('[data-motion="end-task"] .group-empty')
    assert.ok(taskEmpty === null, 'the group shows its empty note beside a row')
    assertWaitsForLeave(leave, 'end-task')
    assertFoldFadesIn(leave)
    assert.equal(await leave.isGone(), true, 'the dismissed row is still drawn after its leave')

    const { drawnRows } = await import('../src/tab-state')
    const { read } = await import('../src/tab-ui')
    leave.state.ledger = { ...leave.state.ledger, items: [] }
    await read()
    await leave.settle()
    assert.equal(drawnRows.get(kept.id)?.track.state, 'leaving', 'the row the ledger drops does not leave')
    const keptLeftAt = Date.now()
    await leave.after(20)
    leave.moves.length = 0
    fold()?.click()
    await leave.settle()
    assertWaitsForLeave({ ...leave, leftAt: keptLeftAt }, 'closed-task')
  })
})
