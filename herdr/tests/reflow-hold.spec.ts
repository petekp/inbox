import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { demoScreen, uiOn } from './fixtures'
import { columnOf } from './gpui-stand-in'
import { paintOf } from './frame-paint'
import { layout } from './layout'
import { Springs } from './test-springs'
import { FRAME_MS } from './frame-grid'

const { spacedEls } = await import('../src/paint-space')
const { blockEl } = await import('../src/paint-blocks')
const { moveRows } = await import('../src/motion')
const { NO_TRACKS } = await import('../src/tracks')
const { Heights } = await import('../src/heights')
const { HeldFades } = await import('../src/held-fades')
const { BoxAims } = await import('../src/box-aims')
const { InsetWraps } = await import('../src/inset-wraps')
const { ReflowHold } = await import('../src/reflow-hold')
const { LINE, nestStep } = await import('../src/paint-theme')
const { tabBlocks } = await import('../src/draw')

const PANE = 202
const FLIP_AT = 400
const END_AT = 2000

type Page = { blocks: Block[]; step: number }

const openPage = (): Page => {
  const ask = tabBlocks(demoScreen(), uiOn('overview')).find(b => b.id === 's3-ask')
  if (ask?.kind !== 'status') throw new Error('the demo Status has no nested ask')

  return { blocks: [{ ...ask, depth: 1, tree: [] }], step: nestStep(PANE, false) }
}

const metPage = (): Page => {
  const open = openPage()

  return { blocks: open.blocks.map(b => ({ ...b, isAtText: true as const })), step: nestStep(PANE, true) }
}

function glide(before: Page, after: Page) {
  const heights = new Heights()
  const springs = new Springs()
  const fades = new HeldFades()
  const boxes = new BoxAims()
  const insets = new InsetWraps()
  const reflow = new ReflowHold()
  let tracks = NO_TRACKS
  const cuts: { at: number; box: string; by: number }[] = []
  const restHeights: number[] = []
  for (let at = 0; at < END_AT; at += FRAME_MS) {
    const page = at < FLIP_AT ? before : after
    const now = 1_000_000 + at
    const isFirst = at === 0
    const moved = moveRows(page.blocks, tracks, now, isFirst, false, heights)
    tracks = moved.tracks
    const base = paintOf(moved.motion, heights, () => isFirst, now, new Map(), PANE, fades, boxes, insets)
    const paint = { ...base, step: page.step, reflow }
    const tree = columnOf(spacedEls(moved.blocks, paint, blockEl), LINE)
    fades.drew()
    boxes.drew()
    insets.drew(now)
    springs.declare(tree)
    const { sized, over, fits } = layout(tree, id => springs.shown().get(id), 0, PANE)
    for (const f of fits)
      if (f.id?.startsWith('fit ') && f.content > f.height + 0.5) cuts.push({ at, box: f.id, by: f.content - f.height })
    for (const { node, height } of [...sized, ...over]) node.onSize?.({ width: PANE, height }, null)
    restHeights.push(fits.find(f => f.id === 'fit s3-ask')?.content ?? NaN)
    springs.step(FRAME_MS)
  }

  return { cuts, restHeights }
}

test('a goal met moves its milestones in only once their boxes have opened to the height they wrap to, so no line is cut as it rewraps', () => {
  const { cuts, restHeights } = glide(openPage(), metPage())

  expect(restHeights.at(-1)).toBeGreaterThan(restHeights[FLIP_AT / FRAME_MS - 1] ?? Infinity)
  expect(cuts).toEqual([])
})

test('a goal reopened moves its milestones out only once their boxes have opened to the height they wrap to while they slide, so no button is cut as it rewraps', () => {
  const { cuts } = glide(metPage(), openPage())

  expect(cuts).toEqual([])
})
