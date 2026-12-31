import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, leaveFaintMs } from '../../core/view/row-motion'
import { opacityNow } from './tab-harness'
import { inRefusal, refusedAfter, row } from './tab-refusal'

test('an answer refused after its old form shows faint goes on showing the title from where the settled title had faded in', async context => {
  await inRefusal(context, async tab => {
    const answeredMs = leaveFaintMs(1) + 11
    assert.ok(answeredMs < LEAVE_FADE_MS)
    const { turnedAt } = await refusedAfter(tab, { answeredMs })
    const shownAt = (el: HTMLElement, at: number) =>
      opacityNow(
        tab.fades.findLast(f => f.el === el),
        at,
      ) ?? 1
    const titles = [...row().querySelectorAll<HTMLElement>('.title-part')]
    assert.ok(titles.length > 1, 'the row draws the title of only one form')
    let checks = 0
    for (let at = turnedAt; at <= turnedAt + LEAVE_FADE_MS; at += 5, checks++) {
      const hidden = titles.reduce((h, t) => h * (1 - shownAt(t, at)), 1)
      assert.ok(1 - hidden > 0.8, `the title shows at ${1 - hidden}, ${at - turnedAt} ms after the turn`)
    }
    assert.ok(checks > 0)
    const settledFade = tab.fades.findLast(
      f => f.el.matches('.settled-line .title-part') && f.startsAt < turnedAt && f.to === 1,
    )
    if (!settledFade) throw new Error('the settled title never faded in')
    const settledShown = opacityNow(settledFade, turnedAt) ?? 1
    const leftFades = tab.fades.filter(
      f => f.el.matches('.form-left .settled-line .title-part') && f.to === 0 && f.startsAt >= turnedAt,
    )
    assert.ok(leftFades.length > 0, 'the settled title does not fade out')
    for (const f of leftFades)
      assert.ok(
        f.from <= settledShown + 0.01,
        `the settled title fades out from ${f.from}, over the ${settledShown} it showed`,
      )
  })
})
