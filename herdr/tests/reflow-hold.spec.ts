import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { demoScreen, uiOn } from './fixtures'
import { allOf, columnOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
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
const { LINE, statusNesting } = await import('../src/paint-theme')
const { tabBlocks } = await import('../src/draw')

const PANE = 202
const FLIP_AT = 400
const END_AT = 2000

type Page = { blocks: Block[]; step: number; inset: number }

const openPage = (): Page => {
  const ask = tabBlocks(demoScreen(), uiOn('overview')).find(b => b.id === 's3-ask')
  if (ask?.kind !== 'status') throw new Error('the demo Status has no nested ask')

  const { step, inset } = statusNesting(PANE, false)

  return { blocks: [{ ...ask, depth: 1, tree: [] }], step, inset }
}

const metPage = (pane = PANE): Page => {
  const open = openPage()

  const { step, inset } = statusNesting(pane, true)

  return { blocks: open.blocks.map(b => ({ ...b, isAtText: true as const })), step, inset }
}

const WIDE = 300

type Frame = { page: Page; pane: number; isAtOnce: boolean }

const flipAt =
  (before: Page, after: Page) =>
  (at: number): Frame => ({ page: at < FLIP_AT ? before : after, pane: PANE, isAtOnce: at === 0 })

function glide(frameAt: (at: number, placed: boolean[]) => Frame) {
  const heights = new Heights()
  const springs = new Springs()
  const fades = new HeldFades()
  const boxes = new BoxAims()
  const insets = new InsetWraps()
  const reflow = new ReflowHold()
  let tracks = NO_TRACKS
  const cuts: { at: number; box: string; by: number }[] = []
  const restHeights: number[] = []
  const boxHeights: number[] = []
  const placed: boolean[] = []
  const sharedIds = new Set<string>()
  for (let at = 0; at < END_AT; at += FRAME_MS) {
    const { page, pane, isAtOnce } = frameAt(at, placed)
    const now = 1_000_000 + at
    const moved = moveRows(page.blocks, tracks, now, isAtOnce, false, heights)
    tracks = moved.tracks
    const base = paintOf(moved.motion, heights, () => isAtOnce, now, new Map(), pane, fades, boxes, insets)
    const paint = { ...base, step: page.step, statusInset: page.inset, reflow }
    const tree = columnOf(
      spacedEls(moved.blocks, paint, (b, p) => {
        const isShown = b.id === 's3-ask' && p.boxes === boxes
        if (isShown) placed.push(p.step === page.step && b.isAtText === page.blocks[0]?.isAtText)
        return blockEl(b, p)
      }),
      LINE,
    )
    for (const id of sharedMotionIds(tree)) sharedIds.add(id)
    fades.drew()
    boxes.drew()
    insets.drew(now)
    springs.declare(tree)
    const { sized, over, fits } = layout(tree, id => springs.shown().get(id), 0, pane)
    for (const f of fits)
      if (f.id?.startsWith('fit ') && f.content > f.height + 0.5) cuts.push({ at, box: f.id, by: f.content - f.height })
    for (const { node, height } of [...sized, ...over]) node.onSize?.({ width: pane, height }, null)
    const fit = fits.find(f => f.id === 'fit s3-ask')
    restHeights.push(fit?.content ?? NaN)
    boxHeights.push(fit?.height ?? NaN)
    springs.step(FRAME_MS)
  }

  return { cuts, restHeights, boxHeights, placed, sharedIds }
}

function sharedMotionIds(tree: Painted): string[] {
  const copies = allOf(tree).filter(n => n.id?.startsWith('reflow ') === true)
  const inCopies = new Set(copies.flatMap(c => allOf(c).slice(1)))
  const shownIds = new Set(allOf(tree).flatMap(n => (inCopies.has(n) || n.id === null ? [] : [n.id])))
  const hasMotion = (n: Painted) => n.springs.size > 0 || n.transitions.size > 0

  return [...inCopies].flatMap(n => (n.id !== null && hasMotion(n) && shownIds.has(n.id) ? [n.id] : []))
}

const FLIP_FRAME = FLIP_AT / FRAME_MS

test('a goal met moves its milestones in only once their boxes have opened to the height they wrap to, so no line is cut as it rewraps', () => {
  const { cuts, restHeights } = glide(flipAt(openPage(), metPage()))

  expect(restHeights.at(-1)).toBeGreaterThan(restHeights[FLIP_FRAME - 1] ?? Infinity)
  expect(cuts).toEqual([])
})

test('a goal reopened moves its milestones out only once their boxes have opened to the height they wrap to while they slide, so no button is cut as it rewraps', () => {
  const { cuts, restHeights } = glide(flipAt(metPage(), openPage()))

  expect(Math.max(...restHeights.slice(FLIP_FRAME))).toBeGreaterThan(restHeights[FLIP_FRAME - 1] ?? Infinity)
  expect(cuts).toEqual([])
})

test('a page that first draws onto a met goal, as a tab switch does, places its milestones at once', () => {
  const { placed } = glide(at => ({
    page: at < FLIP_AT ? openPage() : metPage(),
    pane: PANE,
    isAtOnce: at === 0 || at === FLIP_AT,
  }))

  expect(placed[FLIP_FRAME]).toBe(true)
})

test('a width change while the milestones wait for their boxes moves them at once', () => {
  const { placed } = glide(at => ({
    page: at < FLIP_AT ? openPage() : at === FLIP_AT ? metPage() : metPage(WIDE),
    pane: at <= FLIP_AT ? PANE : WIDE,
    isAtOnce: at === 0,
  }))

  expect(placed.slice(FLIP_FRAME, FLIP_FRAME + 2)).toEqual([false, true])
})

test('a width change soon after the milestones move lets their box go to the new width height at once', () => {
  let widenAt: number | null = null
  const { boxHeights, restHeights } = glide((at, placed) => {
    const isMoved = at > FLIP_AT && placed.at(-1) === true
    if (isMoved && widenAt === null) widenAt = at + 2 * FRAME_MS
    const isWide = widenAt !== null && at >= widenAt

    return {
      page: at < FLIP_AT ? openPage() : metPage(isWide ? WIDE : PANE),
      pane: isWide ? WIDE : PANE,
      isAtOnce: at === 0,
    }
  })
  if (widenAt === null) throw new Error('the milestones never moved')
  const widenFrame = widenAt / FRAME_MS

  expect(restHeights[widenFrame]).toBeLessThan(restHeights[widenFrame - 1] ?? 0)
  expect(boxHeights[widenFrame + 10]).toBeLessThan(boxHeights[widenFrame - 1] ?? 0)
})

test('a hidden copy names each moving part apart from the lines it measures for, so their springs never pull the held lines early', () => {
  const met = glide(flipAt(openPage(), metPage()))
  const reopened = glide(flipAt(metPage(), openPage()))

  expect([...met.sharedIds, ...reopened.sharedIds]).toEqual([])
})

function heldFirstDraws() {
  const reflow = new ReflowHold()
  const heights = new Heights()
  const drawAt = (page: Page, isDoneFoldLevel: boolean, now: number, extra: Block[] = []) => {
    const base = paintOf(new Map(), heights, () => false, now, new Map(), PANE, new HeldFades(), new BoxAims())
    const paint = { ...base, step: page.step, statusInset: page.inset, isDoneFoldLevel, reflow }

    return reflow.begin([...page.blocks, ...extra], paint)
  }
  drawAt(openPage(), false, 1_000_000)
  const met = metPage()
  const arrived = met.blocks.map(b => ({ ...b, id: `${b.id} arrived` }))

  return { reflow, held: drawAt(met, true, 1_000_000 + FRAME_MS, arrived), met }
}

test('a block that first draws while a met goal holds its milestones draws at the met inset, not the open goal’s', () => {
  const { held, met } = heldFirstDraws()
  const arrived = held.blocks.find(b => b.id.endsWith(' arrived'))

  expect(arrived?.isAtText).toBe(true)
  expect(held.p.statusInset).toBe(met.inset)
  expect(met.inset).toBeGreaterThan(0)
})

test('the Status rows level with their done folds only when the held lines move, or at once when the width changes', () => {
  const { reflow, held } = heldFirstDraws()
  const now = 1_000_000 + 2 * FRAME_MS

  expect(held.p.isDoneFoldLevel).toBe(false)
  expect(reflow.levelFor(true, held.p.rowTextRoom, now)).toBe(false)
  expect(reflow.levelFor(true, held.p.rowTextRoom + 40, now)).toBe(true)
})
