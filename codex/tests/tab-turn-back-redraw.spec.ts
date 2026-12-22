import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_MS } from '../../core/view/springs'
import { inRefusal, refusedAfter } from './tab-refusal'

test('a draw 20 ms after an answer is refused still holds the row until its old answers show faint', async context => {
  await inRefusal(context, async tab => {
    const { growsAt, oldFaintAt } = await refusedAfter(tab, { redrawAfterMs: 20 })
    assert.ok(
      Math.abs(growsAt - oldFaintAt) <= FRAME_MS,
      `the row grows ${growsAt - oldFaintAt} ms after its old answers show faint`,
    )
  })
})
