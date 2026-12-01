import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leaveFaintMs } from '../../core/view/row-motion'
import { opacityNow } from './tab-harness'
import { inRefusal, refusedAfter, row } from './tab-refusal'

test('an answer refused late in its fade goes on showing the title from where the settled title had faded in', async context => {
  await inRefusal(context, async tab => {
    const { turnedAt, oldFadeEnds } = await refusedAfter(tab, { answeredMs: leaveFaintMs(1) - 10 })
    const shownAt = (el: HTMLElement, at: number) =>
      opacityNow(
        tab.fades.findLast(f => f.el === el),
        at,
      ) ?? 1
    const titles = [...row().querySelectorAll<HTMLElement>('.text:not(.short) > .title-part')]
    for (let at = turnedAt; at <= oldFadeEnds; at += 5) {
      const hidden = titles.reduce((h, t) => h * (1 - shownAt(t, at)), 1)
      assert.ok(1 - hidden > 0.8, `the title shows at ${1 - hidden}, ${at - turnedAt} ms after the turn`)
    }
  })
})
