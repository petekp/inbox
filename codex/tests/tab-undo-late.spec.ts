import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAINT_OPACITY, enterDelayMs, leaveFaintMs } from '../../core/view/row-motion'
import { springFrames } from '../../core/view/springs'
import { inTab, opacityNow } from './tab-harness'

const TITLE = '.title-part, .what'

const entry = () => {
  const el = Array.from(document.querySelectorAll<HTMLElement>('[data-motion]')).find(e =>
    e.dataset.motion?.includes('i1'),
  )
  if (!el) throw new Error('no entry for i1')
  return el
}

const buttonOf = (el: Element, label: string) => {
  const button = Array.from(el.querySelectorAll<HTMLElement>('button')).find(b =>
    b.textContent?.trim().startsWith(label),
  )
  if (!button) throw new Error(`no ${label} button`)
  return button
}

test('an Undo pressed once the settled form shows fades that form out from what it showed, holds the height until that form shows faint, then grows from rest with its panel faint and fades the panel in as the space nearly opens', async context => {
  await inTab(
    async ({ fades, moves, settle, after, answerPresses }) => {
      await import('../src/tab')
      const { read } = await import('../src/tab-ui')
      await settle()
      await read()
      await settle()
      await after(600)
      buttonOf(entry(), 'Dismiss').click()
      await settle()
      await after(leaveFaintMs(1) + 25)
      const shownOf = (el: HTMLElement) => opacityNow(fades.findLast(f => f.el === el)) ?? 1
      const undo = entry().querySelector<HTMLElement>('.row.settled .key.undo')
      if (!undo) throw new Error('the settled form draws no Undo')
      const shown = shownOf(undo)
      const undoneAt = Date.now()
      buttonOf(entry(), 'Undo').click()
      await settle()
      answerPresses(null)
      await settle()
      answerPresses(null)
      await settle()
      const leftFades = fades.filter(
        f => f.startsAt >= undoneAt && f.to === 0 && f.el.closest('.form-left') !== null && !f.el.matches(TITLE),
      )
      assert.ok(leftFades.length > 0, 'the settled form does not fade out')
      assert.ok(shown < 1, `the settled form shows whole, at ${shown}, when Undo is pressed`)
      for (const f of leftFades)
        assert.ok(f.from <= shown + 0.01, `${f.el.className} fades out from ${f.from}, over the ${shown} it showed`)
      const regrow = moves.find(m => m.key.includes('i1') && m.startsAt >= undoneAt)
      if (!regrow) throw new Error('the row does not grow back')
      const [height, ...rest] = regrow.heights
      const rests = rest.at(-1)
      if (height === undefined || rests === undefined) throw new Error('the row grows back with no keyframes')
      assert.ok(
        Math.abs(regrow.delay - leaveFaintMs(shown)) <= 1,
        `the height holds ${regrow.delay} ms, not until the form shows faint`,
      )
      assert.deepEqual(regrow.heights.slice(0, 4), springFrames({ x: height, v: 0 }, rests).slice(0, 4))
      const panelFades = () =>
        fades.filter(f => f.el.matches('.panel') && entry().contains(f.el) && f.el.closest('.form-left') === null)
      const panelFaint = panelFades().find(f => f.startsAt >= undoneAt && f.to < 1)
      if (!panelFaint) throw new Error('the panel does not show as the row grows back')
      assert.equal(panelFaint.startsAt, regrow.startsAt)
      assert.equal(panelFaint.to, FAINT_OPACITY)
      const opensAt = regrow.startsAt + enterDelayMs(rests, { x: height, v: 0 })
      for (const f of panelFades().filter(f => f.startsAt >= undoneAt && f.to > FAINT_OPACITY))
        assert.ok(
          f.startsAt >= opensAt - 1,
          `the panel fades in ${opensAt - f.startsAt} ms before its space nearly opens`,
        )
    },
    context,
    { isPressHeld: true },
  )
})
