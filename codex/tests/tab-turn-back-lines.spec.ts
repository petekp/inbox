import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CUT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { inTab, item, opacityNow } from './tab-harness'

const asked = (options: string[]) => ({
  ...item('i1', 'Which gesture clears a glance?', 1),
  kind: 'question' as const,
  options,
})

test('an answer refused 30 ms after its press, by a question asked again with more answers, keeps the old answers fading, and the new ones wait under the cut opacity until the row grows, while the title never dims', async context => {
  await inTab(
    async ({ state, moves, fades, settle, after, answerPresses }) => {
      state.ledger = { ...state.ledger, items: [asked(['Pinch']), item('i2', 'Tag the release', 2)] }
      await import('../src/tab')
      const { read } = await import('../src/tab-ui')
      await settle()
      await read()
      await settle()
      await after(600)
      const row = () => {
        const el = Array.from(document.querySelectorAll<HTMLElement>('[data-motion]')).find(e =>
          e.dataset.motion?.includes('i1'),
        )
        if (!el) throw new Error('no row for i1')
        return el
      }
      const click = async (selector: string, text?: string) => {
        const el = [...row().querySelectorAll<HTMLElement>(selector)].find(e => !text || e.textContent?.trim() === text)
        if (!el) throw new Error(`row i1 has no ${selector} ${text ?? ''}`)
        el.click()
        await settle()
      }
      assert.ok(row().querySelector('.panel') !== null, 'the question does not open at the first read')
      await click('.panel button', 'Pinch')
      assert.ok(row().querySelector('.row.settled') !== null, 'the answered question does not settle at its press')
      await after(30)
      moves.length = 0
      state.ledger = {
        ...state.ledger,
        items: [asked(['Pinch', 'Flick', 'Tap the frame']), item('i2', 'Tag the release', 2)],
      }
      const turnedAt = Date.now()
      answerPresses('The question changed before your answer reached the agent.')
      await settle()
      assert.ok(
        row().querySelector('.form-left .panel') !== null,
        'the turned-back row drops its old answers as they fade',
      )
      const panel = row().querySelector<HTMLElement>(':scope > :not(.form-left) .panel')
      if (!panel) throw new Error('the turned-back row draws no panel')
      const grows = moves.filter(m => m.key.includes('i1'))
      assert.ok(grows.length > 0, 'the turned-back row does not grow')
      const growsAt = Math.min(...grows.map(m => m.startsAt))
      const oldFadeEnds = turnedAt - 30 + LEAVE_FADE_MS
      assert.ok(
        Math.abs(growsAt - oldFadeEnds) <= FRAME_MS,
        `the row grows ${growsAt - oldFadeEnds} ms after its old answers fade out`,
      )
      const shown =
        opacityNow(
          fades.findLast(f => f.el === panel),
          growsAt,
        ) ?? 1
      assert.ok(shown < CUT_OPACITY, `the new answers show at ${shown} as the row starts to grow`)
      const shownAt = (el: HTMLElement, at: number) =>
        opacityNow(
          fades.findLast(f => f.el === el),
          at,
        ) ?? 1
      const titles = [...row().querySelectorAll<HTMLElement>('.text:not(.short) > .title-part')]
      for (let at = turnedAt; at <= oldFadeEnds; at += 10) {
        const hidden = titles.reduce((h, t) => h * (1 - shownAt(t, at)), 1)
        assert.ok(1 - hidden > 0.8, `the title shows at ${1 - hidden}, ${at - turnedAt} ms after the turn`)
      }
    },
    context,
    { isPressHeld: true },
  )
})
