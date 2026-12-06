import { ENTER_FADE_MS, LEAVE_FADE_MS, lineMoveShare, LINE_MOVE_MS, SLIDE_PX } from '../../core/view/row-motion'
import { otherListKey } from './tab-motion-keys'
import { drawnRows, root, tabState } from './tab-state'
import { later } from './tab-host'
import { FADE_EASING, opacityOf } from './tab-glide'
import { isKeptInPlace, keepInPlace, keptOffset, letGo } from './tab-leave-in-place'

/** Where a line is drawn: its top on the page, its height, its depth and its opacity. */
type Drawn = { top: number; height: number; depth: number; opacity: number }

/** A move under way: the keys of its two rows, where its copy is drawn now, and what ends it. */
type Move = { toKey: string; fromKey: string; drawn: () => Drawn; end: (shouldRestore?: boolean) => void }

type LineMoveState = {
  moves: Set<Move>
  gliders: Set<HTMLElement>
  cleared: Map<HTMLElement, Cleared>
  heldLines: Set<HeldLine>
  glideStartAt: symbol | null
  hasGlideStarted: boolean
  holds: number
}

const state: LineMoveState = {
  moves: new Set<Move>(),
  gliders: new Set<HTMLElement>(),
  cleared: new Map<HTMLElement, Cleared>(),
  heldLines: new Set<HeldLine>(),
  glideStartAt: null,
  hasGlideStarted: false,
  holds: 0,
}

const { moves, gliders, cleared, heldLines } = state

const depthOf = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--depth')) || 0

/** Runs `read` with every running animation at its end, so a layout it reads is the one the draw settles to. */
function atRest<T>(read: () => T): T {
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
function finishFades(el: HTMLElement) {
  for (const anim of el.getAnimations({ subtree: true })) {
    if (isOpacityFade(anim) && anim.effect?.getComputedTiming().endTime !== Infinity) anim.finish()
  }
}

type End = { el: HTMLElement; key: string }
type Pair = { to: End; from: End }
type Rest = { left: number; width: number; top: number; height: number }

type Run<T> = { items: T[]; weight: number }

/**
 * The run of `items` where each top is below the one before it, with the most weight. A line out of that run would
 * cross the others on its way, so it stays out.
 */
function heaviestRising<T extends { top: number }>(items: T[], weightOf: (item: T) => number): Set<T> {
  const best = new Map<T, Run<T>>()
  let heaviest: Run<T> = { items: [], weight: 0 }
  for (const [i, item] of items.entries()) {
    let run: Run<T> = { items: [], weight: 0 }
    for (const before of items.slice(0, i)) {
      const beforeRun = best.get(before)
      if (beforeRun && before.top < item.top && beforeRun.weight > run.weight) run = beforeRun
    }
    const chain = { items: [...run.items, item], weight: run.weight + weightOf(item) }
    best.set(item, chain)
    if (chain.weight > heaviest.weight) heaviest = chain
  }
  return new Set(heaviest.items)
}

/**
 * Moves each Status row that enters in this draw while the row for the same line in the other list leaves, such as a
 * subject Remove on the goal takes out of the goal's milestones, from the leaving row's box to the place it rests in
 * once the draw settles. The two rows read as one line. A copy of the entering row is drawn over the page at the
 * leaving row's box and, after `waitMs`, the wait of a block that leaves, moves on the height spring, its depth moving
 * with it, so its mark, text and tree lines travel together. The copy covers the rows it crosses. The rows themselves
 * stay hidden until it arrives. Lines that the other list sorts into a different order would cross on the way, so only
 * the longest run that keeps its order moves, and the rest enter and leave where they are. A draw that changes either
 * row of a move under way ends that move, so a line turned back never stays hidden and never draws two copies. A line
 * that turns back, such as on an Undo during Remove's glide, starts at once from where its copy was drawn, not from its
 * row, and the run that moves keeps it over any number of lines that do not turn back, so its copy never vanishes
 * mid-air.
 */
export function moveLines(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
  const turned = new Map<string, Drawn>()
  for (const move of [...moves]) {
    if (!changed.has(move.toKey) && !changed.has(move.fromKey)) continue
    turned.set(move.toKey, move.drawn())
    move.end(false)
  }
  startLineMoves(els, changed, waitMs, turned)
  if (moves.size === 0 && state.holds === 0) restoreRows()
  else if (moves.size === 0) restoreLanded()
  if (moves.size > 0 || state.holds > 0) holdCleared()
  if ((moves.size > 0 || state.holds > 0) && !state.hasGlideStarted) {
    clearRows(els.filter(el => drawnRows.get(el.dataset.motion ?? '')?.track.state === 'entering'))
  }
  holdSlidingRows(els, changed, waitMs)
}

const drawnOf = (el: HTMLElement): Drawn => {
  const box = el.getBoundingClientRect()
  return { top: box.top + window.scrollY, height: box.height, depth: depthOf(el), opacity: opacityOf(el) }
}

/** `turned` holds where each line whose move just ended was drawn, by the key of the row its copy was drawn for. */
function startLineMoves(
  els: HTMLElement[],
  changed: ReadonlySet<string>,
  waitMs: number,
  turned: ReadonlyMap<string, Drawn>,
) {
  const pairs: Pair[] = []
  for (const el of els) {
    const key = el.dataset.motion
    const fromKey = key === undefined ? null : otherListKey(key)
    if (key === undefined || fromKey === null || !changed.has(key)) continue
    if (drawnRows.get(key)?.track.state !== 'entering' || drawnRows.get(fromKey)?.track.state !== 'leaving') continue
    const from = els.find(other => other.dataset.motion === fromKey)
    if (from) pairs.push({ to: { el, key }, from: { el: from, key: fromKey } })
  }
  if (pairs.length === 0) return
  const nowBoxes = new Map(els.map(el => [el, el.getBoundingClientRect()]))
  const { rests, others } = atRest(() => ({
    rests: pairs.map(pair => {
      const box = pair.to.el.getBoundingClientRect()
      return { left: box.left, width: box.width, top: box.top + window.scrollY, height: box.height }
    }),
    others: els
      .map(el => {
        const box = el.getBoundingClientRect()
        const now = nowBoxes.get(el)
        const top = box.top + window.scrollY
        const isShown = box.height > 1 || (now?.height ?? 0) > 1
        const isMoving = now === undefined || Math.abs(box.top - now.top) > 2 || Math.abs(box.height - now.height) > 2
        return { el, top, bottom: box.bottom + window.scrollY, isShown, isMoving }
      })
      .filter(box => box.isShown),
  }))
  const moving = pairs
    .map((pair, i) => ({
      pair,
      rest: rests[i] ?? null,
      top: rests[i]?.top ?? 0,
      start: turned.get(pair.from.key) ?? drawnOf(pair.from.el),
    }))
    .sort((a, b) => a.start.top - b.start.top)
  const turnedWeight = moving.length + 1
  const gliding = [...heaviestRising(moving, line => (turned.has(line.pair.from.key) ? turnedWeight : 1))].filter(
    line => line.rest,
  )
  const glidingEls = new Set(gliding.flatMap(line => [line.pair.to.el, line.pair.from.el]))
  const glideStart = performance.now() + Math.max(waitMs, LEAVE_FADE_MS)
  const crossed = new Set<HTMLElement>()
  for (const line of gliding) {
    if (!line.rest) continue
    const spanTop = Math.min(line.rest.top, line.start.top)
    const spanBottom = Math.max(line.rest.top, line.start.top) + line.rest.height
    for (const box of others) {
      const isCrossed = box.top < spanBottom && box.bottom > spanTop
      if (!glidingEls.has(box.el) && (isCrossed || box.isMoving)) crossed.add(box.el)
    }
  }
  clearRows(crossed)
  gliding.forEach((line, i) => {
    const startsAt = turned.has(line.pair.from.key) ? performance.now() : glideStart
    if (line.rest) moveLine(line.pair.to, line.pair.from, line.start, line.rest, startsAt, gliding.length - i)
  })
  const start = Symbol('glide start')
  state.glideStartAt = start
  state.hasGlideStarted = false
  later(
    () => {
      if (state.glideStartAt !== start || moves.size === 0) return
      state.hasGlideStarted = true
      settleLayout()
      restoreRows()
    },
    Math.max(0, glideStart - performance.now()),
  )
}

/** How far an entering row may be from the place it rests in before it waits there for the draw to settle. */
const SLIDE_HOLD_PX = 48

/**
 * Ends every move of the Status page's layout, all but its fades, so each row stands where it rests. The rows that
 * entered with the glides are out of sight when the glides start, so they move there in one frame and fade in in place.
 */
function settleLayout() {
  const page = root.querySelector<HTMLElement>('main.status-page')
  for (const anim of page?.getAnimations({ subtree: true }) ?? []) {
    const end = anim.effect?.getComputedTiming().endTime
    if (!isOpacityFade(anim) && typeof end === 'number' && Number.isFinite(end)) anim.finish()
  }
}

const stateOf = (el: HTMLElement) => drawnRows.get(el.dataset.motion ?? '')?.track.state

/**
 * Holds out of sight each Status row that enters far from the place it rests in, such as the lower list's rows while
 * the goal's space closes above them, and fades it in where it rests once the draw settles. Rows on the other tabs
 * fade in as their space opens. A shown Status row that leaves that far from where it is drawn fades where it is
 * (`keepInPlace`). So no Status row slides across the page. A kept row that a draw turns back, or one faded out of a
 * glide's way, is held out of sight from where it is drawn until the hold ends, so a line that turns back before its
 * glide starts never shows it where it rests mid-fade.
 */
function holdSlidingRows(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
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
  state.holds++
  later(() => {
    state.holds--
    if (moves.size === 0 && state.holds === 0) restoreRows()
  }, waitMs + LINE_MOVE_MS)
}

/**
 * A row faded out of the way of the glides under way: its fade's keyframes, the fade that holds it at no opacity, and
 * the page time the fade started.
 */
type Cleared = { keyframes: Keyframe[]; out: Animation; startedAt: CSSNumberish | null }

const CLEAR_TIMING: KeyframeAnimationOptions = { duration: LEAVE_FADE_MS, easing: FADE_EASING, fill: 'forwards' }

/**
 * Fades rows out of the way of the glides under way, as the lines that leave fade, so a row and its tree lines leave
 * together. Each row fades where it is drawn while the layout moves under it (`keepInPlace`). Rows already cleared
 * stay as they are, and rows that leave fade out on their own.
 */
function clearRows(rows: Iterable<HTMLElement>) {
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
      out: el.animate(keyframes, CLEAR_TIMING),
      startedAt: document.timeline.currentTime,
    })
  }
  keepInPlace(shown)
}

/**
 * A tree line held at no opacity: the element and pseudo-element that draw it, and its hold. One that joins a gliding
 * line waits for the glides to end, since the line's copy does not draw it.
 */
type HeldLine = { el: HTMLElement; pseudo: '::before' | '::after'; hold: Animation; isUntilLanded: boolean }

/** Whether the glides under way hold this row out of sight. */
export const isHeldRow = (el: HTMLElement) => cleared.has(el)

/** Whether this row is one of the two rows of a line gliding now. */
export const isGlidingRow = (el: HTMLElement) => gliders.has(el)

export const isHeldLine = (el: HTMLElement) => [...heldLines].some(line => line.el === el)

/**
 * Holds an entering tree line out of sight with the rows it joins: until they are restored, or with `isUntilLanded`,
 * until the glides end.
 */
export function holdLine(el: HTMLElement, pseudo: '::before' | '::after', isUntilLanded = false): Animation {
  const keyframes = [{ opacity: 0 }, { opacity: 0 }]
  const hold = el.animate(keyframes, { duration: LEAVE_FADE_MS, fill: 'forwards', pseudoElement: pseudo })
  heldLines.add({ el, pseudo, hold, isUntilLanded })
  return hold
}

/**
 * Puts each cleared row's fade on top again, where it has reached, since a fade a later draw started on a cleared row
 * would otherwise show it. A fade that draw cancelled restarts from the time it first started, not from its start.
 */
function holdCleared() {
  for (const [el, { keyframes, out, startedAt }] of cleared) {
    const startTime = out.startTime ?? startedAt
    out.cancel()
    const again = el.animate(keyframes, CLEAR_TIMING)
    if (startTime !== null) again.startTime = startTime
    cleared.set(el, { keyframes, out: again, startedAt })
  }
}

/**
 * Fades the cleared rows back in where they rest, with the tree lines held with them. A line that joins a gliding line
 * waits until no glide is under way.
 */
function restoreRows() {
  for (const [el, { out }] of cleared) {
    out.cancel()
    letGo(el)
    const state = drawnRows.get(el.dataset.motion ?? '')?.track.state
    if (!el.isConnected || state === 'leaving') continue
    const isEntering = state === 'entering'
    if (isEntering) for (const anim of el.getAnimations()) if (isOpacityFade(anim)) anim.cancel()
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS })
  }
  cleared.clear()
  for (const line of heldLines) if (!line.isUntilLanded || moves.size === 0) restoreLine(line)
}

/** Fades in the tree lines that waited for the glides to end, once none is under way. */
function restoreLanded() {
  for (const line of heldLines) if (line.isUntilLanded) restoreLine(line)
}

/** Ends a tree line's hold, and fades it in unless it has started to leave. */
function restoreLine(line: HeldLine) {
  heldLines.delete(line)
  line.hold.cancel()
  if (line.el.isConnected && !line.el.matches('.connector-leaving, .arm-leaving')) {
    line.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS, pseudoElement: line.pseudo })
  }
}

/**
 * A gliding copy's background, the page's, which covers the rows it crosses. Within `SLIDE_PX` of its place the copy
 * overlaps only its neighbors' padding, so its background fades out there, and the tree lines its row passes beside
 * show before it lands.
 */
const landingBackground = (px: number) =>
  `color-mix(in srgb, var(--bg) ${Math.round(Math.min(1, px / SLIDE_PX) * 100)}%, transparent)`

/**
 * Starts each running CSS animation of `target`, such as a working mark's pulse, at the point `source`'s own has
 * reached, so the line does not change phase when its copy appears or hands the place back.
 */
function syncRunningAnimations(source: HTMLElement, target: HTMLElement) {
  const targets = [target, ...Array.from(target.querySelectorAll<HTMLElement>('*'))]
  const sources = [source, ...Array.from(source.querySelectorAll<HTMLElement>('*'))]
  sources.forEach((el, i) => {
    const twin = targets[i]
    if (!twin) return
    for (const anim of el.getAnimations()) {
      if (!('animationName' in anim)) continue
      const twinAnim = twin
        .getAnimations()
        .find((a: Animation) => 'animationName' in a && a.animationName === anim.animationName)
      if (twinAnim && anim.currentTime !== null) twinAnim.currentTime = anim.currentTime
    }
  })
}

/** `stack` is higher for a line that sits higher on the page, so a line's background never covers the text of the line above. */
function moveLine(to: End, from: End, start: Drawn, rest: Rest, startedAt: number, stack: number) {
  const toDepth = depthOf(to.el)
  const copy = to.el.cloneNode(true) as HTMLElement
  copy.removeAttribute('data-motion')
  copy.setAttribute('inert', '')
  copy.setAttribute('aria-hidden', 'true')
  copy.style.cssText += ';position:absolute;margin:0;opacity:1;pointer-events:none;transform:none;overflow:visible'
  copy.style.zIndex = String(stack)
  const list = document.createElement('div')
  list.className = 'list'
  list.style.cssText = 'position:absolute;inset:0'
  list.appendChild(copy)
  const layer = document.createElement('div')
  layer.className = 'status-page'
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;padding:0;margin:0;background:none'
  layer.appendChild(list)
  document.body.appendChild(layer)
  syncRunningAnimations(to.el, copy)
  if (start.opacity < 1) {
    copy.animate([{ opacity: start.opacity }, { opacity: 1 }], {
      duration: ENTER_FADE_MS * (1 - start.opacity),
      easing: FADE_EASING,
    })
  }
  to.el.style.visibility = 'hidden'
  from.el.style.visibility = 'hidden'
  let drawn = start
  let isEnded = false

  const move: Move = {
    toKey: to.key,
    fromKey: from.key,
    drawn: () => ({ ...drawn, opacity: opacityOf(copy) }),
    end: (shouldRestore = true) => {
      if (isEnded) return
      isEnded = true
      moves.delete(move)
      gliders.delete(to.el)
      gliders.delete(from.el)
      if (to.el.isConnected) syncRunningAnimations(copy, to.el)
      layer.remove()
      if (to.el.isConnected) finishFades(to.el)
      to.el.style.visibility = ''
      from.el.style.visibility = ''
      if (moves.size === 0) state.hasGlideStarted = false
      if (!shouldRestore) return
      if (moves.size === 0 && state.holds === 0) restoreRows()
      else if (moves.size === 0) restoreLanded()
    },
  }
  moves.add(move)
  gliders.add(to.el).add(from.el)
  later(move.end, Math.max(0, startedAt - performance.now()) + LINE_MOVE_MS + 100)
  const frame = (now = performance.now()) => {
    if (isEnded) return
    const share = lineMoveShare(now - startedAt)
    if (tabState.isDisposed || !to.el.isConnected || share >= 1) return move.end()
    const along = (a: number, b: number) => a + (b - a) * share
    const depth = along(start.depth, toDepth)
    drawn = { ...drawn, top: along(start.top, rest.top), height: along(start.height, rest.height), depth }
    copy.style.left = `${rest.left}px`
    copy.style.width = `${rest.width}px`
    copy.style.top = `${drawn.top - window.scrollY}px`
    copy.style.height = `${drawn.height}px`
    copy.style.background = landingBackground(Math.abs(rest.top - drawn.top))
    copy.style.setProperty('--depth', String(drawn.depth))
    requestAnimationFrame(frame)
  }
  frame()
}
