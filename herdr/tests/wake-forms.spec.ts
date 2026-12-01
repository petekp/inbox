import './gpui-stand-in'
import { expect, test } from 'bun:test'

const { REPORT_MS, wakeFramesOf } = await import('./wake-frames')
const { NEXT_FRAME_MS } = await import('../src/block-glide')
type Step = import('./frames').Step
const { tabBlocks } = await import('../src/draw')
const { NOW, demoScreen, outOn, uiOn, withDismissedAsk } = await import('./fixtures')

const settleOf = (id: string) => {
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: id }))
  const dismissed = tabBlocks(withDismissedAsk(id, NOW), uiOn('needsYou', { selected: id }))
  const steps: Step[] = [
    [0, open],
    [0, outOn(open, id, 'dismiss', 'Dismiss', 'mark'), 'input'],
    [100, dismissed],
  ]
  const { fading, shown, titles } = wakeFramesOf(steps, 600)
  const firstAt = shown.find(s => s.block === id && s.text === 'Dismissed')?.at
  const fadeAt = fading.find(
    f => firstAt !== undefined && f.at >= firstAt && f.id === `form ${id}` && f.target === 1,
  )?.at
  const movesAt = titles.find(t => t.id === id && fadeAt !== undefined && t.at >= fadeAt && !t.isBoxResting)?.at
  if (firstAt === undefined || fadeAt === undefined || movesAt === undefined)
    throw new Error(`${id} never drew its settled form, faded it in or moved its box`)

  return { firstAt, fadeAt, movesAt }
}

test.each(['d13', 'd11'])(
  'a row that settles, %s, drawn only at its wakes, starts its settled lines on the draw its size report brings',
  id => {
    const { firstAt, fadeAt } = settleOf(id)
    expect(fadeAt - firstAt).toBe(REPORT_MS)
  },
)

test.each(['d13', 'd11'])(
  'a row that settles, %s, drawn only at its wakes, starts toward its settled height within a frame of its settled lines',
  id => {
    const { firstAt, movesAt } = settleOf(id)
    expect(movesAt - firstAt).toBeLessThanOrEqual(NEXT_FRAME_MS)
  },
)
