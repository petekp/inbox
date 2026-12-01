import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CUT_OPACITY } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { opacityNow } from './tab-harness'
import { inRefusal, refusedAfter, row } from './tab-refusal'

test('an answer refused 30 ms after its press, by a question asked again with more answers, keeps the old answers fading, grows once they show faint, and the new ones wait under the cut opacity until the row grows, while the title never dims', async context => {
  await inRefusal(context, async tab => {
    const { turnedAt, growsAt, oldFadeEnds, oldFaintAt } = await refusedAfter(tab)
    const { fades } = tab
    assert.ok(
      Math.abs(growsAt - oldFaintAt) <= FRAME_MS,
      `the row grows ${growsAt - oldFaintAt} ms after its old answers show faint`,
    )
    const panel = row().querySelector<HTMLElement>(':scope > :not(.form-left) .panel')
    if (!panel) throw new Error('the turned-back row draws no panel')
    const shownAt = (el: HTMLElement, at: number) =>
      opacityNow(
        fades.findLast(f => f.el === el),
        at,
      ) ?? 1
    assert.ok(
      shownAt(panel, growsAt) < CUT_OPACITY,
      `the new answers show at ${shownAt(panel, growsAt)} as the row starts to grow`,
    )
    const titles = [...row().querySelectorAll<HTMLElement>('.text:not(.short) > .title-part')]
    for (let at = turnedAt; at <= oldFadeEnds; at += 10) {
      const hidden = titles.reduce((h, t) => h * (1 - shownAt(t, at)), 1)
      assert.ok(1 - hidden > 0.8, `the title shows at ${1 - hidden}, ${at - turnedAt} ms after the turn`)
    }
  })
})
