import * as layout from '../../core/view/layout'
import { FRAME_MS, HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { glides, isRunning } from './tab-glide'
import { later } from './tab-host'
import { drawnRows, root, tabState } from './tab-state'

/**
 * Where the goal's lines sit, and the Status list's indent step that goes with it. A met goal's text and milestones sit
 * at the text column, a mark further in, so they wrap narrower and its milestones step in less. An open goal's sit at
 * the mark column. The page reads the place from `data-goal-at` on the document.
 *
 * When a draw meets or reopens the goal, the lines slide to their new place over the settle time, and the step glides
 * with them. A line that wraps to more lines on the way would be cut by its box while the box opened, so the move
 * waits in three phases, as Herdr's `ReflowHold` does:
 *
 * 1. `opening`: the lines stay where they are, with the step they had, while each line whose height the move changes
 *    glides to the tallest height it takes on the way and holds it. A line wraps tallest at the text column with the
 *    wider step: a met goal's text wraps at the text column from the slide's start, and an open goal's keeps that wrap
 *    until the slide has settled.
 * 2. `moving`: once those lines are open, the lines slide and the step glides, rewrapping inside the space held.
 * 3. `ending`: once the slide has settled, a draw lets each line go and glides it to its new height.
 *
 * With no line to hold, the lines slide at once. Reduced motion, a page other than the Status page and a change of the
 * tab's width move them at once too. A flip back before the lines move lets them go where they are. A flip back once
 * they move keeps the space held and slides them back, then ends as any move does.
 */
type Phase = 'opening' | 'moving' | 'ending'

type Hold = { isMet: boolean; phase: Phase; heights: Map<string, number> | null; timer: number }

let pageWidth: number | null = null
let placedMet: boolean | null = null
let hold: Hold | null = null

const html = () => document.documentElement

const isMotionReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function stepFor(isMet: boolean): number {
  if (pageWidth === null) throw new Error('the Status step was asked for before the page had a width')

  return layout.indentStep(pageWidth, layout.STATUS_INDENT_PT, layout.statusRowsInsetPt(isMet))
}

function setStep(step: number) {
  html().style.setProperty('--status-step', `${step}px`)
  html().style.setProperty('--status-actions-outdent', `${layout.actionsOutdent(step, layout.STATUS_INDENT_PT)}px`)
}

/** Draws the goal's lines at a met or open goal's place, with its step. `isGliding` slides them there. */
function place(isMet: boolean, isGliding: boolean) {
  if (isGliding) html().classList.add('status-step-glides')
  placedMet = isMet
  html().dataset.goalAt = isMet ? 'text' : 'mark'
  if (pageWidth !== null) setStep(stepFor(isMet))
}

/** Sets the step from the page's width, at once. A move under way takes its place at once too. */
export function setPageWidth(width: number) {
  if (width === pageWidth) return
  pageWidth = width
  html().classList.remove('status-step-glides')
  if (hold) return endHoldAtOnce()
  if (placedMet !== null) place(placedMet, false)
}

/**
 * Places the goal's lines for the drawn Status, before the draw renders. A draw that meets or reopens the goal starts
 * a move, which holds the lines where they are until `holdGoalSpace` has measured what grows.
 */
export function setStatusStep() {
  const page = tabState.view?.statusPage
  if (!page) return
  const isMet = page.goal?.isMet === true
  if (hold?.isMet === isMet) return
  if (hold) return turnBack(hold)
  const isFlip = placedMet !== null && placedMet !== isMet
  const canHold = !isMotionReduced() && pageWidth !== null && root.querySelector('.status-head.goal') !== null
  if (isFlip && canHold) hold = { isMet, phase: 'opening', heights: null, timer: 0 }
  else place(isMet, isFlip)
}

const motionOf = (key: string) =>
  [...root.querySelectorAll<HTMLElement>('[data-motion]')].find(el => el.dataset.motion === key) ?? null

/** The drawn lines that hold no other moving part, by motion key: the goal's text and each row, less those leaving. */
function lines(): [string, HTMLElement][] {
  return [...root.querySelectorAll<HTMLElement>('.status-page [data-motion]')].flatMap(el => {
    const key = el.dataset.motion
    const isLine = el.querySelector('[data-motion]') === null && drawnRows.get(key ?? '')?.track.state !== 'leaving'
    return key !== undefined && isLine ? [[key, el] as [string, HTMLElement]] : []
  })
}

/**
 * The height each line takes where it wraps tallest during the move, by motion key, for each line whose height the
 * move changes: one that wraps taller on the way, or ends at another height. It draws the lines in each place for a
 * moment, with transitions off, so nothing on the page starts to move.
 */
function tallestHeights(isMet: boolean): Map<string, number> {
  const drawn = lines()
  const heights = () => drawn.map(([, el]) => el.getBoundingClientRect().height)
  html().dataset.goalMeasure = ''
  const now = heights()
  html().dataset.goalAt = 'text'
  setStep(Math.max(stepFor(isMet), stepFor(!isMet)))
  const tallest = heights()
  place(isMet, false)
  const end = heights()
  place(!isMet, false)
  html().getBoundingClientRect()
  delete html().dataset.goalMeasure
  const isChanged = (n: number) =>
    Math.abs((tallest[n] ?? 0) - (now[n] ?? 0)) >= 0.5 || Math.abs((end[n] ?? 0) - (now[n] ?? 0)) >= 0.5

  return new Map(drawn.flatMap(([key], n) => (isChanged(n) ? [[key, tallest[n] ?? 0]] : [])))
}

/**
 * Holds the space each line of a goal move needs, after the draw renders and before its rows move. The draw that
 * starts the move measures it, and every draw of the move sets it again, since a draw can draw a line anew.
 */
export function holdGoalSpace() {
  if (!hold || hold.phase === 'ending') return
  hold.heights ??= tallestHeights(hold.isMet)
  for (const [key, height] of hold.heights) {
    const el = motionOf(key)
    if (el) el.style.height = `${height}px`
  }
  if (hold.phase === 'opening') queueMicrotask(moveWhenOpen)
}

/** Moves the lines once every line that grows has opened: when the height moves the draw started have settled. */
function moveWhenOpen() {
  const h = hold
  if (!h || h.phase !== 'opening' || !h.heights) return
  window.clearTimeout(h.timer)
  const ends = [...h.heights.keys()].flatMap(key => {
    const el = motionOf(key)
    const g = el ? glides.get(el) : undefined
    return g && isRunning(g.anim) ? [g.startsAt + HEIGHT_SETTLE_MS] : []
  })
  const waitMs = Math.max(0, ...ends.map(end => end - Date.now()))
  if (waitMs === 0) return move(h)
  h.timer = later(() => move(h), waitMs)
}

function move(h: Hold) {
  if (h !== hold) return
  h.phase = 'moving'
  place(h.isMet, true)
  html().getBoundingClientRect()
  h.timer = later(
    () => {
      if (h !== hold) return
      h.phase = 'ending'
      tabState.draw()
    },
    HEIGHT_SETTLE_MS + 2 * FRAME_MS,
  )
}

function freeLines(h: Hold) {
  for (const key of h.heights?.keys() ?? []) motionOf(key)?.style.removeProperty('height')
}

/** Lets each line of a settled move go, after the draw measures and before its rows move, so they glide to their height. */
export function freeGoalSpace() {
  if (hold?.phase !== 'ending') return
  freeLines(hold)
  hold = null
}

/**
 * Turns a move back when a draw flips the goal again before it ends. Lines still opening have not moved, so they are
 * let go after the draw measures and glide to their height. Lines on the way keep the space held, which is the
 * tallest of both places, and slide back.
 */
function turnBack(h: Hold) {
  window.clearTimeout(h.timer)
  if (h.phase === 'opening') {
    freeLines(h)
    hold = null
    return
  }
  h.isMet = !h.isMet
  move(h)
}

function endHoldAtOnce() {
  if (!hold) return
  window.clearTimeout(hold.timer)
  freeLines(hold)
  const { isMet } = hold
  hold = null
  place(isMet, false)
}
