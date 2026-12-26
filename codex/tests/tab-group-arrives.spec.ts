import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_MS } from '../../core/view/springs'
import { inTab, item } from './tab-harness'
import { groupTitleText } from './tab-leave'

test("a group's first row brings the group in with one move, which the row inside it does not repeat", async context => {
  const task = item('i1', 'Check the build', 1)
  const question = { ...item('i2', 'Keep the old format?', 1), kind: 'question' as const, options: ['Yes', 'No'] }
  await inTab(async ({ state, moves, settle, after }) => {
    state.ledger = { ...state.ledger, items: [question], closed: [] }
    await import('../src/tab')
    const { read } = await import('../src/tab-ui')
    await settle()
    await read()
    await settle()
    await after(600)
    assert.equal(groupTitleText(), 'Questions')
    moves.length = 0
    state.ledger = { ...state.ledger, items: [question, task] }
    await read()
    await settle()
    await after(FRAME_MS)
    assert.equal(groupTitleText(), 'Questions, Tasks')
    assert.deepEqual(
      moves.map(m => m.key).filter(key => key === 'rows-task' || key === task.id),
      ['rows-task'],
    )
  }, context)
})
