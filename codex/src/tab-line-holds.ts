import { ENTER_FADE_MS, LEAVE_FADE_MS, LINE_MOVE_MS } from '../../core/view/row-motion'
import { drawnRows, root } from './tab-state'
import { cancelTimer, later } from './tab-host'
import { FADE_EASING, opacityOf, play } from './tab-glide'
import { isKeptInPlace, keepInPlace, keptOffset, letAllGo, letGo } from './tab-leave-in-place'

/** Where a line is drawn: its top on the page, its height, its depth and its opacity. */
export type Drawn = { top: number; height: number; depth: number; opacity: number }

/** A move under way: the keys of its two rows, where its copy is drawn now, and what ends it. */
type Move = { toKey: string; fromKey: string; drawn: () => Drawn; end: (shouldRestore?: boolean) => void }

/**
 * A row faded out of the way of the glides under way: its fade's keyframes, the fade that holds it at no opacity, and
 * the page time the fade started.
 */
type Cleared = { keyframes: Keyframe[]; out: Animation; startedAt: CSSNumberish | null }

/**
 * A tree line held at no opacity: the element and pseudo-element that draw it, and its hold. One that joins a gliding
 * line waits for the glides to end, since the line's copy does not draw it.
 */
type HeldLine = { el: HTMLElement; pseudo: '::before' | '::after'; hold: Animation; isUntilLanded: boolean }

type LineMoveState = {
  moves: Set<Move>
  gliders: Set<HTMLElement>
  cleared: Map<HTMLElement, Cleared>
  heldLines: Set<HeldLine>
  glideStartAt: symbol | null
  hasGlideStarted: boolean
  /** The timers of the holds under way, each of which ends one. */
  holds: Set<number>
}

export const lineMoveState: LineMoveState = {
  moves: new Set<Move>(),
  gliders: new Set<HTMLElement>(),
  cleared: new Map<HTMLElement, Cleared>(),
  heldLines: new Set<HeldLine>(),
  glideStartAt: null,
  hasGlideStarted: false,
  holds: new Set<number>(),
}

const { moves, gliders, cleared, heldLines, holds } = lineMoveState

/** Runs `read` with every running animation at its end, so a layout it reads is the one the draw settles to. */
export function atRest<T>(read: () => T): T {
  const held = (document.getAnimations?.() ?? []).map(anim => ({ anim, at: anim.currentTime }))
  for (const { anim } of held) {
    const end = anim.effect?.getComputedTiming().endTime
    if (typeof end === 'number' && Number.isFinite(end)) anim.currentTime = end
  }
  try {
    return read()
  } finally {
    for (const { anim, at } of held) anim.currentTime = at
  }
}

const isOpacityFade = (anim: Animation) =>
  anim.effect instanceof KeyframeEffect && anim.effect.getKeyframes().some(k => k.opacity !== undefined)

/** Ends the fades an entering row still has, so it shows whole when the moving copy hands its place back. */
export function finishFades(el: HTMLElement) {
  for (const anim of el.getAnimations({ subtree: true })) {
    if (isOpacityFade(anim) && anim.effect?.getComputedTiming().endTime !== Infinity) anim.finish()
  }
}

/** How far an entering row may be from the place it rests in before it waits there for the draw to settle. */
const SLIDE_HOLD_PX = 48

/**
 * Ends every move of the Status page's layout, all but its fades, so each row stands where it rests. The rows that
 * entered with the glides are out of sight when the glides start, so they move there in one frame and fade in in place.
 */
export function settleLayout() {
  const page = root.querySelector<HTMLElement>('main.status-page')
  for (const anim of page?.getAnimations({ subtree: true }) ?? []) {
    const end = anim.effect?.getComputedTiming().endTime
    if (!isOpacityFade(anim) && typeof end === 'number' && Number.isFinite(end)) anim.finish()
  }
}

const stateOf = (el: HTMLElement) => drawnRows.get(el.dataset.motion ?? '')?.track.state

/**
 * Holds out of sight each Status row that enters far from the place it rests in, such as the parts' rows while
 * the goal's space closes above them, and fades it in where it rests once the draw settles. Rows on the other tabs
 * fade in as their space opens. A shown Status row that leaves that far from where it is drawn fades where it is
 * (`keepInPlace`). So no Status row slides across the page. A kept row that a draw turns back, or one faded out of a
 * glide's way, is held out of sight from where it is drawn until the hold ends, so a line that turns back before its
 * glide starts never shows it where it rests mid-fade.
 */
export function holdSlidingRows(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
  const moving = els.filter(el => {
    const isOnStatusPage = el.closest('main.status-page') !== null
    const isStatusRowEntering = changed.has(el.dataset.motion ?? '') && stateOf(el) === 'entering' && isOnStatusPage
    const isLeavingShown = stateOf(el) === 'leaving' && isOnStatusPage && !gliders.has(el) && opacityOf(el) > 0.01
    return isStatusRowEntering || isLeavingShown || isKeptInPlace(el)
  })
  if (moving.length === 0) return
  const nowTops = moving.map(el => el.getBoundingClientRect().top)
  const restTops = atRest(() => moving.map(el => el.getBoundingClientRect().top - keptOffset(el)))
  const sliding = moving.filter((_, i) => Math.abs((restTops[i] ?? 0) - (nowTops[i] ?? 0)) > SLIDE_HOLD_PX)
  keepInPlace(moving.filter(el => isKeptInPlace(el) || (sliding.includes(el) && stateOf(el) === 'leaving')))
  const held = moving.filter(el => stateOf(el) !== 'leaving' && (sliding.includes(el) || isKeptInPlace(el)))
  if (held.length === 0) return
  clearRows(held)
  const hold = later(() => {
    holds.delete(hold)
    if (moves.size === 0 && holds.size === 0) restoreRows()
  }, waitMs + LINE_MOVE_MS)
  holds.add(hold)
}

const CLEAR_TIMING: KeyframeAnimationOptions = { duration: LEAVE_FADE_MS, easing: FADE_EASING, fill: 'forwards' }

/**
 * Fades rows out of the way of the glides under way, as the lines that leave fade, so a row and its tree lines leave
 * together. Each row fades where it is drawn while the layout moves under it (`keepInPlace`). Rows already cleared
 * stay as they are, and rows that leave fade out on their own.
 */
export function clearRows(rows: Iterable<HTMLElement>) {
  const shown: HTMLElement[] = []
  for (const el of rows) {
    const state = drawnRows.get(el.dataset.motion ?? '')?.track.state
    if (cleared.has(el) || gliders.has(el) || state === 'leaving') continue
    const isEntering = state === 'entering'
    const from = opacityOf(el)
    if (from > 0.01) shown.push(el)
    const keyframes = isEntering ? [{ opacity: 0 }] : [{ opacity: from }, { opacity: 0 }]
    cleared.set(el, {
      keyframes,
      out: play(el, keyframes, CLEAR_TIMING),
      startedAt: document.timeline.currentTime,
    })
  }
  keepInPlace(shown)
}

/** Whether the glides under way hold this row out of sight. */
export const isHeldRow = (el: HTMLElement) => cleared.has(el)

/** Whether this row is one of the two rows of a line gliding now. */
export const isGlidingRow = (el: HTMLElement) => gliders.has(el)

export const isHeldLine = (el: HTMLElement) => [...heldLines].some(line => line.el === el)

/**
 * Holds an entering tree line out of sight with the rows it joins: until they are restored, or with `isUntilLanded`,
 * until the glides end. A line shown at `from` fades out first.
 */
export function holdLine(el: HTMLElement, pseudo: '::before' | '::after', isUntilLanded = false, from = 0): Animation {
  const keyframes = [{ opacity: from }, { opacity: 0 }]
  const hold = play(el, keyframes, { duration: LEAVE_FADE_MS, fill: 'forwards', pseudoElement: pseudo })
  heldLines.add({ el, pseudo, hold, isUntilLanded })
  return hold
}

/**
 * Puts each cleared row's fade on top again, where it has reached, since a fade a later draw started on a cleared row
 * would otherwise show it. A fade that draw cancelled restarts from the time it first started, not from its start.
 */
export function holdCleared() {
  for (const [el, { keyframes, out, startedAt }] of cleared) {
    const startTime = out.startTime ?? startedAt
    out.cancel()
    const again = play(el, keyframes, CLEAR_TIMING)
    if (startTime !== null) again.startTime = startTime
    cleared.set(el, { keyframes, out: again, startedAt })
  }
}

/**
 * Fades the cleared rows back in where they rest, with the tree lines held with them. A line that joins a gliding line
 * waits until no glide is under way.
 */
export function restoreRows() {
  for (const [el, { out }] of cleared) {
    out.cancel()
    letGo(el)
    const state = drawnRows.get(el.dataset.motion ?? '')?.track.state
    if (!el.isConnected || state === 'leaving') continue
    const isEntering = state === 'entering'
    if (isEntering) for (const anim of el.getAnimations()) if (isOpacityFade(anim)) anim.cancel()
    play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS })
  }
  cleared.clear()
  for (const line of heldLines) if (!line.isUntilLanded || moves.size === 0) restoreLine(line)
}

/** Ends every hold at once, with no fade, so each row and tree line shows where it rests. */
export function dropHolds() {
  for (const hold of holds) cancelTimer(hold)
  holds.clear()
  for (const { out } of cleared.values()) out.cancel()
  cleared.clear()
  for (const { hold } of heldLines) hold.cancel()
  heldLines.clear()
  letAllGo()
}

/** Fades in the tree lines that waited for the glides to end, once none is under way. */
export function restoreLanded() {
  for (const line of heldLines) if (line.isUntilLanded) restoreLine(line)
}

/** Ends a tree line's hold, and fades it in unless it has started to leave. */
function restoreLine(line: HeldLine) {
  heldLines.delete(line)
  line.hold.cancel()
  if (line.el.isConnected && !line.el.matches('.connector-leaving')) {
    play(line.el, [{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS, pseudoElement: line.pseudo })
  }
}
