import type { Block } from '../src/blocks'
import type { Paint } from '../src/paint-theme'
import { checkMotionIds, columnOf, fieldOf } from './gpui-stand-in'
import type { MotionIds } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { boxOf, checkFadeIds, fadesOn } from './fade-boxes'
import { type Box, layout, linesOf } from './layout'
import { armsOf, gapsOf, looseArmsOf, segmentsOf } from './connector-gaps'
import type { Arm, Gap, Hidden } from './connector-gaps'
import { StrokeFades, armReturnOf } from './stroke-fades'
import { Fades } from './text-fades'
import { Springs } from './test-springs'
import { TextTops } from './text-tops'
import { FIRST_FRAME_AT, FRAME_MS } from './frame-grid'
import type { StrokeShown } from './stroke-fades'

/** An arm drawn back, in one frame with no transition, from `from` to `to` while the row it leads to shows `row`. */
type ArmReturn = { at: number; id: string; from: number; to: number; row: number }

const { spacedEls } = await import('../src/paint-space')
const { blockEl } = await import('../src/paint-blocks')
const { moveRows } = await import('../src/motion')
const { WAIT_OPACITY } = await import('../src/form-swap')
const { fetchedIn } = await import('./fetched-steps')
const { filledRows, offSpringBy } = await import('./off-spring')
const { NO_TRACKS } = await import('../src/tracks')
const { Heights, MOVED_TO } = await import('../src/heights')
const { holdLinesAbove, NO_LINES_ABOVE } = await import('../src/held-line')
const { heldAsDrawn } = await import('../src/held-drawn')
const { LINE, LINE_HEIGHT, TEXT } = await import('../src/paint-theme')
const { CUT_OPACITY } = await import('../../core/view/row-motion')
const { HeldFades } = await import('../src/held-fades')
const { BoxAims } = await import('../src/box-aims')
const { nextDrawAt } = await import('../src/wake')

const PANE_WIDTH = 300
const LEADING_PX = (LINE_HEIGHT - TEXT) / 2

/** A box that moved off its spring in one frame, by `by` px, at `opacity`. `textMoved` is the brightest text its block moved off its spring then. */
type Jump = { at: number; id: string; by: number; opacity: number; textMoved?: number }
type TitleForm = { at: number; id: string; tall: number; short: number; box: number; isBoxResting: boolean }
type ColumnGap = Gap & { at: number }
type Cut = { at: number; box: string; text: string; share: number; opacity: number }
type Fading = { at: number; id: string; height: number; opacity: number; target: number; isEasedIn: boolean }
type Shown = {
  at: number
  block: string
  place: string
  text: string
  opacity: number
  share: number
  isFormPart: boolean
}
type ShownLine = { block: string; text: string; top: number; height: number; opacity: number }
type Rest = { fits: { id: string | null; height: number; content: number }[]; lines: ShownLine[] }

const isThroughLetters = (hidden: number, line: number): boolean =>
  hidden % line > LEADING_PX && hidden % line < line - LEADING_PX

function blockOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return up.id.slice(4)
  return ''
}

function placeOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (fadesOn(up.id)) return up.id ?? ''
  return ''
}

function isFormPart(n: Painted): boolean {
  for (let up: Painted | null = n; up; up = up.parent)
    if (up.id?.startsWith('size rest ') || up.id?.startsWith('mark ')) return true
  return false
}

function shownTexts(placed: Map<Painted, Box>): { node: Painted; share: number }[] {
  return [...placed].flatMap(([n, b]) => {
    const isText = n.text !== null || n.field !== null
    if (!isText || n.kids.some(k => !k.style.isAbsolute) || b.height <= 0) return []
    let top = b.top
    let bottom = b.top + b.height
    for (let up = n.parent; up; up = up.parent) {
      const clip = placed.get(up)
      if (!up.style.isClipped || !clip) continue
      top = Math.max(top, clip.top)
      bottom = Math.min(bottom, clip.top + clip.height)
    }
    return [{ node: n, share: Math.max(0, bottom - top) / b.height }]
  })
}

function cutTexts(placed: Map<Painted, Box>): { node: Painted; share: number }[] {
  return [...placed].flatMap(([n, b]) => {
    const isText = n.text !== null || n.field !== null
    if (!isText || n.kids.some(k => !k.style.isAbsolute) || b.height <= 0) return []
    let top = b.top
    let bottom = b.top + b.height
    for (let up = n.parent; up; up = up.parent) {
      const clip = placed.get(up)
      if (!up.style.isClipped || !clip) continue
      top = Math.max(top, clip.top)
      bottom = Math.min(bottom, clip.top + clip.height)
    }
    const line = b.height / linesOf(n)
    const isCut =
      bottom > top && (isThroughLetters(top - b.top, line) || isThroughLetters(b.top + b.height - bottom, line))

    return isCut ? [{ node: n, share: (bottom - top) / b.height }] : []
  })
}

/**
 * The opacity below which a stroke whose fade runs out shows nothing a person sees. Two strokes that fade out together
 * end their fades a frame apart, and one at 0.011 against one that has ended is no break (#1127's seed).
 */
export const SHOWN_OPACITY = 0.02

/** Whether a draw sets an element to show nothing: no opacity, or `WAIT_OPACITY`, too faint to show. */
const isSetHidden = (n: Painted): boolean => n.style.opacity !== undefined && n.style.opacity <= WAIT_OPACITY

/** A stroke the draw hides: it, or a box around it, is set to show nothing, whether or not its fade has ended. */
const declaredHidden = (n: Painted): Hidden => {
  for (let up: Painted | null = n; up; up = up.parent) if (isSetHidden(up)) return 'faded'
  return null
}

const isBoxFade = (n: Painted): boolean =>
  n.transitions.get('opacity') !== undefined &&
  n.style.opacity !== undefined &&
  !n.style.isAbsolute &&
  boxOf(n) !== null

const fieldState = fieldOf('Pinch ships in the beta')

function paintOf(
  motion: Paint['motion'],
  heights: InstanceType<typeof Heights>,
  isAtOnce: (key: string) => boolean,
  now: number,
  closedSeen = new Map<string, number>(),
  rowTextRoom?: number,
  fades = new HeldFades(),
  boxes = new BoxAims(),
): Paint {
  const noop = () => {}

  return {
    t: new Proxy({}, { get: () => '#808080' }),
    press: noop,
    select: noop,
    collapse: noop,
    pick: noop,
    motion,
    heights,
    isAtOnce,
    measure: (key: string, size: { width: number; height: number }, _cx: unknown, isWidthDrawn?: boolean) =>
      void heights.measure(key, size, 1, isWidthDrawn),
    now,
    newRows: new Map(),
    closedSeen,
    tab: 'needsYou',
    timeLeft: new Map(),
    input: () => fieldState,
    mono: 'Menlo',
    isNarrow: false,
    listRoom: null,
    fades,
    boxes,
    ...(rowTextRoom === undefined ? {} : { rowTextRoom }),
  } as unknown as Paint
}

export function layoutAtRest(blocks: Block[], measuredWidths: Record<string, number> = {}, rowTextRoom = PANE_WIDTH) {
  const heights = new Heights()
  for (const [key, width] of Object.entries(measuredWidths))
    heights.measure(key, { width, height: LINE_HEIGHT }, 1, true)
  const now = 1_000_000
  const moved = moveRows(blocks, NO_TRACKS, now, true, false, heights)
  const paint = paintOf(moved.motion, heights, () => true, now, new Map(), rowTextRoom)

  return layout(
    columnOf(
      spacedEls(moved.blocks, paint, b => blockEl(b, paint)),
      LINE,
    ),
    () => undefined,
  )
}

export class Frames {
  private reports: { at: number; node: Painted; height: number }[] = []

  private isMeasured = false

  constructor(private measureLagMs: number) {
    const measure = this.heights.measure.bind(this.heights)
    this.heights.measure = (...args) => (this.isMeasured = measure(...args) || this.isMeasured)
  }

  private tracks = NO_TRACKS
  private heights = new Heights()
  private linesAbove = NO_LINES_ABOVE
  private springs = new Springs()
  private fades = new Fades()
  private strokeFades = new StrokeFades()
  private drawings = new StrokeFades(/^drawing /)
  private held = new HeldFades()
  private boxes = new BoxAims()
  private closedSeen = new Map<string, number>()
  private lastShown = new Map<string, number>()
  private last: Map<string, Box> | null = null
  private motionIds: MotionIds | null = null
  private fadeEnds = new Map<string, { end: number; opacity: number }>()
  private drawnIds = new Set<string>()
  private textTops = new TextTops()
  jumps: Jump[] = []
  shrinks: Jump[] = []
  titles: TitleForm[] = []
  gaps: ColumnGap[] = []
  breaks: ColumnGap[] = []
  looseArms: (Arm & { at: number })[] = []
  armReturns: ArmReturn[] = []
  listHeights: number[] = []
  slides: number[][] = []
  cuts: Cut[] = []
  fading: Fading[] = []
  shown: Shown[] = []
  strokes: StrokeShown[] = []
  rest: Rest = { fits: [], lines: [] }
  sampleMs = 0
  samples: { at: number; id: string; opacity: number }[] = []

  private stepFades(now: number, ms: number) {
    let done = 0
    do {
      const step = this.sampleMs > 0 ? Math.min(this.sampleMs, ms - done) : ms
      this.fades.step(step)
      done += step
      if (this.sampleMs > 0)
        for (const [id, f] of this.fades.states) this.samples.push({ at: now + done, id, opacity: f.shown })
    } while (done < ms)
  }

  showPage() {
    this.last = null
    this.tracks = NO_TRACKS
    this.linesAbove = NO_LINES_ABOVE
    this.motionIds = null
  }

  private hiddenStrokes(root: Painted, now: number): (n: Painted) => Hidden {
    const fadeEnds = new Map<string, { end: number; opacity: number }>()
    const drawn = new Set<string>()
    const walk = (n: Painted) => {
      if (n.id) drawn.add(n.id)
      if (n.id && isSetHidden(n)) {
        const opacity = n.style.opacity ?? 0
        const was = this.fadeEnds.get(n.id)
        const hid = was && (was.opacity === opacity || was.end <= now)
        const end = hid ? was.end : this.drawnIds.has(n.id) ? now + (n.transitions.get('opacity') ?? 0) : -Infinity
        fadeEnds.set(n.id, { end, opacity })
      }
      n.kids.forEach(walk)
    }
    walk(root)
    this.fadeEnds = fadeEnds
    this.drawnIds = drawn
    const hiddenAs = (n: Painted): Hidden => {
      const end = n.id ? (fadeEnds.get(n.id)?.end ?? Infinity) : Infinity
      return now < end ? null : end === -Infinity ? 'unopened' : 'faded'
    }

    const isFadedOut = (n: Painted) => {
      const fade = n.id ? this.strokeFades.of(n.id) : null

      return isSetHidden(n) && fade !== null && fade.shown < SHOWN_OPACITY
    }

    return n => {
      for (let up: Painted | null = n; up; up = up.parent) if (hiddenAs(up)) return hiddenAs(up)
      return isFadedOut(n) ? 'faded' : null
    }
  }

  draw(
    blocks: Block[],
    now: number,
    isInput = false,
    fetched?: ReadonlySet<string>,
    nextAt?: (wake: number | null, isMeasured: boolean) => number,
  ) {
    const isFirst = this.last === null
    const resized = this.heights.takeResized()
    const isForming = this.heights.isForming(isFirst, now, isInput)
    const lastAbove = isFirst ? NO_LINES_ABOVE : this.linesAbove
    const held = holdLinesAbove(blocks, lastAbove, now, isForming, isInput)
    const moved = moveRows(held.blocks, this.tracks, now, isFirst, isInput, this.heights, fetched, isForming)
    this.linesAbove = heldAsDrawn(held, lastAbove, moved)
    this.tracks = moved.tracks
    const paint = paintOf(
      moved.motion,
      this.heights,
      key => isForming || resized.has(key),
      now,
      this.closedSeen,
      undefined,
      this.held,
      this.boxes,
    )
    const tree = columnOf(
      spacedEls(moved.blocks, paint, b => blockEl(b, paint)),
      LINE,
    )
    const heldAt = this.held.drew()
    this.boxes.drew()
    this.motionIds = checkMotionIds(tree, this.motionIds, now)
    checkFadeIds(tree)
    const was = this.springs.shown()
    this.springs.declare(tree)
    const shown = this.springs.shown()
    this.fades.declare(tree)
    this.drawings.declare(tree)
    for (const snap of this.strokeFades.declare(tree)) {
      const row = armReturnOf(snap, this.drawings)
      if (row !== null) this.armReturns.push({ at: now, id: snap.node.id ?? '', from: snap.from, to: snap.to, row })
    }
    const { boxes, sized, floating, placed, fits } = layout(tree, id => shown.get(id))
    const lines: ShownLine[] = []
    for (const [id, fade] of this.fades.states)
      this.fading.push({
        at: now,
        id,
        height: boxes.get(id)?.height ?? 0,
        opacity: fade.shown,
        target: fade.target,
        isEasedIn: fade.isEasedIn,
      })
    const plainOf = (node: Painted) => {
      let plain = 1
      for (let up: Painted | null = node; up; up = up.parent)
        if (!fadesOn(up.id) && !isBoxFade(up)) plain *= up.style.opacity ?? 1
      return plain
    }
    for (const { node, share } of cutTexts(placed)) {
      const box = boxOf(node)
      const opacity = this.fades.opacityOf(node) * plainOf(node)
      const text = node.text ?? (node.field ? `text field: ${node.field.value()}` : '')
      if (opacity >= CUT_OPACITY) this.cuts.push({ at: now, box: box ?? '', text, share, opacity })
    }
    for (const { node, share } of shownTexts(placed)) {
      const opacity = this.fades.opacityOf(node) * plainOf(node)
      const text = node.text ?? (node.field ? `text field: ${node.field.value()}` : '')
      const place = placeOf(node)
      this.shown.push({ at: now, block: blockOf(node), place, text, opacity, share, isFormPart: isFormPart(node) })
      const box = placed.get(node)
      if (box && share > 0) lines.push({ block: blockOf(node), text, opacity, ...box })
    }
    const end = placed.get(tree)?.height ?? 0
    this.listHeights.push(end)
    this.slides.push(sized.flatMap(({ node }) => (node.transitions.has('top') ? [node.style.top ?? 0] : [])))
    const hidden = this.hiddenStrokes(tree, now)
    const segments = segmentsOf(tree, placed, hidden)
    for (const gap of gapsOf(segments, end)) this.gaps.push({ at: now, ...gap })
    for (const gap of gapsOf(segmentsOf(tree, placed, declaredHidden), end)) this.breaks.push({ at: now, ...gap })
    for (const arm of looseArmsOf(armsOf(tree, placed, hidden), segments)) this.looseArms.push({ at: now, ...arm })
    this.rest = { fits, lines }
    this.strokes.push(...this.strokeFades.shownIn(placed, now))
    const startsHere = [...moved.motion].filter(([, m]) => m.springId?.endsWith(`${MOVED_TO}${now}`)).map(([id]) => id)
    const isInMovedBlock = (id: string) => startsHere.some(b => id.endsWith(` ${b}`))
    if (this.last && !isForming) {
      const stillAt = (id: string) => (was.has(id) && shown.has(id) ? this.lastShown.get(id) : shown.get(id))
      const filled = filledRows(tree)
      const nodes = new Map<string, Painted>()
      const index = (n: Painted) => {
        if (n.id !== null) nodes.set(n.id, n)
        n.kids.forEach(index)
      }
      index(tree)
      const drawnAt = (id: string) => {
        const node = nodes.get(id)
        return node ? this.fades.opacityOf(node) * plainOf(node) : 1
      }
      const still = layout(tree, stillAt)
      const textMoved = this.textTops.movedOff(still.placed, n => this.fades.opacityOf(n) * plainOf(n), isInMovedBlock)
      for (const [id, box] of still.boxes) {
        const before = this.last.get(id)
        if (!before || isInMovedBlock(id)) continue
        const by = offSpringBy(id, box, before)
        const block = blockOf(nodes.get(id) ?? tree)
        if (by !== null && by >= 0.5)
          this.jumps.push({ at: now, id, by, opacity: drawnAt(id), textMoved: textMoved.get(block) ?? 0 })
        const shrank = filled.has(id) ? before.height - box.height : 0
        if (shrank >= 0.5) this.shrinks.push({ at: now, id, by: shrank, opacity: drawnAt(id) })
      }
    }
    for (const { node } of sized) {
      const id = node.id?.match(/^title (.+)$/)?.[1]
      const text = node.kids.find(k => k.kids.some(c => c.id === `copy whole title ${id}`))
      if (id === undefined || !text) continue
      const box = `fit title ${id}`
      const formShown = (form: string) => {
        const layer = text.kids.flatMap(c => [c, ...c.kids]).find(c => c.id === `${form} ${id}`)
        return this.fades.states.get(`${form} ${id}`)?.shown ?? layer?.style.opacity ?? NaN
      }
      const atRest = text.kids.find(k => !k.style.isAbsolute && k.id === null)
      const whole = text.kids.find(k => k.id === `copy whole title ${id}`)?.text
      const isWholeAtRest = atRest?.text === whole && !atRest?.style.isTruncated && atRest?.style.maxH === undefined
      const tall = atRest ? (isWholeAtRest ? 1 : 0) : formShown('tall')
      const short = atRest ? 1 - tall : formShown('short')
      const isBoxResting = this.springs.isResting(box)
      this.titles.push({ at: now, id, tall, short, box: shown.get(box) ?? NaN, isBoxResting })
    }
    const reports = [...sized, ...floating].map(({ node, height }) => ({ at: now + this.measureLagMs, node, height }))
    this.reports.push(...reports)
    for (const { node, height } of this.reports.filter(r => r.at <= now))
      node.onSize?.({ width: PANE_WIDTH, height }, null)
    this.reports = this.reports.filter(r => r.at > now)
    this.lastShown = shown
    this.textTops.keep(placed)
    const stepMs = nextAt ? nextAt(nextDrawAt(now, moved, [heldAt, held.nextAt]), this.isMeasured) - now : FRAME_MS
    this.isMeasured = false
    this.springs.step(stepMs)
    this.stepFades(now, stepMs)
    this.strokeFades.step(stepMs)
    this.drawings.step(stepMs)
    this.last = boxes
  }
}

export type Step = [number, Block[]] | [number, Block[], 'input' | 'page']

export function framesOf(
  steps: Step[],
  ms = 1500,
  measureLagMs = 0,
  fetchedAt: ReadonlyMap<number, ReadonlySet<string>> = new Map(),
  start = 1_000_000,
): {
  jumps: Jump[]
  shrinks: Jump[]
  titles: TitleForm[]
  gaps: ColumnGap[]
  breaks: ColumnGap[]
  looseArms: (Arm & { at: number })[]
  armReturns: ArmReturn[]
  heights: number[]
  slides: number[][]
  cuts: Cut[]
  fading: Fading[]
  shown: Shown[]
  strokes: StrokeShown[]
  rest: Rest
} {
  const frames = new Frames(measureLagMs)
  const [first] = steps
  if (!first)
    return {
      jumps: [],
      shrinks: [],
      titles: [],
      gaps: [],
      breaks: [],
      looseArms: [],
      armReturns: [],
      heights: [],
      slides: [],
      cuts: [],
      fading: [],
      shown: [],
      strokes: [],
      rest: frames.rest,
    }
  let drawn = -1
  for (let at = FIRST_FRAME_AT; at < ms; at += FRAME_MS) {
    const index = Math.max(
      steps.findLastIndex(([from]) => at >= from),
      0,
    )
    const step = steps[index] ?? first
    const isNewPage = steps.some(([from, , kind]) => kind === 'page' && from > at - FRAME_MS && from <= at)
    if (isNewPage) frames.showPage()
    const folded = index === drawn ? [] : steps.slice(drawn + 1, index + 1)
    const isInput = folded.some(([, , kind]) => kind === 'input')
    const fetched = isInput ? fetchedIn(folded, fetchedAt) : undefined
    frames.draw(step[1], start + at, isInput, fetched)
    drawn = index
  }

  return {
    jumps: frames.jumps.map(j => ({ ...j, at: j.at - start })),
    shrinks: frames.shrinks.map(j => ({ ...j, at: j.at - start })),
    titles: frames.titles.map(t => ({ ...t, at: t.at - start })),
    gaps: frames.gaps.map(g => ({ ...g, at: g.at - start })),
    breaks: frames.breaks.map(g => ({ ...g, at: g.at - start })),
    looseArms: frames.looseArms.map(a => ({ ...a, at: a.at - start })),
    armReturns: frames.armReturns.map(a => ({ ...a, at: a.at - start })),
    heights: frames.listHeights,
    slides: frames.slides,
    cuts: frames.cuts.map(c => ({ ...c, at: c.at - start })),
    fading: frames.fading.map(f => ({ ...f, at: f.at - start })),
    shown: frames.shown.map(s => ({ ...s, at: s.at - start })),
    strokes: frames.strokes.map(s => ({ ...s, at: s.at - start })),
    rest: frames.rest,
  }
}

export const jumpsOf = (steps: Step[], ms = 1500): Jump[] => framesOf(steps, ms).jumps
