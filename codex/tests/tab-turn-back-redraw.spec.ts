import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_MS } from '../../core/view/springs'
import { inRefusal, refusedAfter } from './tab-refusal'

test('a draw 20 ms after an answer is refused still holds the row until its old answers fade out', async context => {
  await inRefusal(context, async tab => {
    const { growsAt, oldFadeEnds } = await refusedAfter(tab, { redrawAfterMs: 20 })
    assert.ok(
      Math.abs(growsAt - oldFadeEnds) <= FRAME_MS,
      `the row grows ${growsAt - oldFadeEnds} ms after its old answers fade out`,
    )
  })
})
