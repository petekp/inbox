import './gpui-stand-in'
import { expect, test } from 'bun:test'

const { framesOf } = await import('./frames')
const { FRAME_MS } = await import('../../core/view/springs')
const { FIRST_FRAME_AT } = await import('./frame-grid')
type Step = import('./frames').Step
const { tabBlocks } = await import('../src/draw')
const { NOW, demoScreen, outOn, uiOn, withDismissedAsk, withQuestion } = await import('./fixtures')

test('a row Undo brings back fades its panel in with its lines once its space is nearly open, or at once when Undo turns back its settle, and a close after it cuts none of its text', () => {
  for (const id of ['d13', 'd11']) {
    const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: id }))
    const dismissed = tabBlocks(withDismissedAsk(id, NOW), uiOn('needsYou', { selected: id }))
    const closed = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd15' }))
    const timings: [number, number, number][] = [
      [60, 76, 0],
      [150, 166, 0],
      [150, 250, 0],
      [250, 266, 0],
      [300, 400, 0],
      [450, 466, 0],
      [60, 76, FRAME_MS],
      [150, 250, FRAME_MS],
      [300, 400, FRAME_MS],
    ]
    for (const [undoAt, backAt, lag] of timings) {
      const steps: Step[] = [
        [0, open],
        [0, outOn(open, id, 'dismiss', 'Dismiss', 'mark'), 'input'],
        [16, dismissed],
        [undoAt, outOn(dismissed, id, 'undo', 'Undo', 'view'), 'input'],
        [backAt, open],
      ]
      const ownCuts = (cuts: { at: number; box: string }[]) => cuts.filter(c => c.at >= undoAt && c.box.endsWith(id))
      const { fading, heights, cuts } = framesOf(steps, backAt + 1200, lag)
      const after = (name: string) => fading.filter(f => f.id === `${name} ${id}` && f.at >= backAt)
      const form = after('form')
      const shown = after('panel').map(f => ({
        at: f.at,
        opacity: f.opacity * (form.find(l => l.at === f.at)?.opacity ?? 1),
      }))
      const shownAt = shown.find(s => s.opacity > 0.01)?.at ?? Infinity
      const fullAt = shown.find(s => s.opacity > 0.99)?.at ?? Infinity
      const formFullAt = form.findLast(f => f.opacity < 0.99)?.at ?? -Infinity
      const movedAt =
        FIRST_FRAME_AT + FRAME_MS * heights.findLastIndex((h, i) => Math.abs(h - (heights[i - 1] ?? h)) > 0.5)
      const closes = [100, 250].map(ms =>
        ownCuts(framesOf([...steps, [backAt + ms, closed, 'input']], backAt + 1200, lag).cuts),
      )
      expect({
        id,
        undoAt,
        lag,
        isShownBeforeRest: shownAt <= Math.max(movedAt, backAt + 2 * FRAME_MS),
        isFullWithLines: fullAt <= formFullAt + FRAME_MS,
        rises: shown.every((s, i) => s.opacity >= (shown[i - 1]?.opacity ?? 0) - 0.01),
        cuts: ownCuts(cuts),
        closes,
      }).toEqual({
        id,
        undoAt,
        lag,
        isShownBeforeRest: true,
        isFullWithLines: true,
        rises: true,
        cuts: [],
        closes: [[], []],
      })
    }
  }
})

test('a row Undo brings back open while its settled form is taller shows its panel with its lines, never after them', () => {
  const session = withQuestion('d13', { ask: 'Show glances while walking or driving?', options: ['No'], rec: 'No' })
  const open = tabBlocks(demoScreen(session), uiOn('needsYou', { selected: 'd13' }))
  const dismissed = tabBlocks(withDismissedAsk('d13', NOW, session), uiOn('needsYou', { selected: 'd13' }))
  const undone = outOn(dismissed, 'd13', 'undo', 'Undo', 'view')
  const formHeights = framesOf([
    [0, undone],
    [0, open],
  ])
    .fading.filter(f => f.id === 'form d13')
    .map(f => f.height)
  expect(formHeights.at(-1) ?? Infinity).toBeLessThan(formHeights[0] ?? 0)
  for (const lag of [0, FRAME_MS])
    for (const undoAt of [300, 450])
      for (const backAfter of [100, 150, 250]) {
        const backAt = undoAt + backAfter
        const steps: Step[] = [
          [0, open],
          [0, outOn(open, 'd13', 'dismiss', 'Dismiss', 'mark'), 'input'],
          [100, dismissed],
          [undoAt, undone, 'input'],
          [backAt, open],
        ]
        const { fading, cuts } = framesOf(steps, backAt + 1200, lag)
        const opacityOf = (name: string, at: number) =>
          fading.find(f => f.id === `${name} d13` && f.at === at)?.opacity ?? 1
        const panelDraws = fading.filter(f => f.id === 'panel d13' && f.at >= backAt).map(f => f.at)
        const trails = panelDraws.filter(at => opacityOf('panel', at) < opacityOf('form', at) - 0.01)
        expect({
          lag,
          undoAt,
          backAfter,
          trails,
          cuts: cuts.filter(c => c.at >= undoAt && c.box.endsWith('d13')),
        }).toEqual({
          lag,
          undoAt,
          backAfter,
          trails: [],
          cuts: [],
        })
      }
})
