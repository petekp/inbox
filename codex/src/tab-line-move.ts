import { ENTER_FADE_MS, LEAVE_FADE_MS, lineMoveShare, LINE_MOVE_MS, SLIDE_PX } from '../../core/view/row-motion'
import { otherListKey } from './tab-motion-keys'
import { drawnRows, tabState } from './tab-state'
import { later } from './tab-host'
import { FADE_EASING, opacityOf } from './tab-glide'
import {
  atRest,
  clearRows,
  dropHolds,
  finishFades,
  holdCleared,
  holdSlidingRows,
  lineMoveState as state,
  restoreLanded,
  restoreRows,
  settleLayout,
} from './tab-line-holds'
import type { Drawn } from './tab-line-holds'

const { moves, gliders } = state

const depthOf = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--depth')) || 0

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
 * step that finishes while the fold of finished ones is open, from the leaving row's box to the place it rests in once
 * the draw settles. The two rows read as one line. A copy of the entering row is drawn over the page at the
 * leaving row's box and, after `waitMs`, the wait of a block that leaves, moves on the height spring, its depth moving
 * with it, so its mark, text and tree lines travel together. The copy covers the rows it crosses. The rows themselves
 * stay hidden until it arrives. Lines that the other list sorts into a different order would cross on the way, so only
 * the longest run that keeps its order moves, and the rest enter and leave where they are. A draw that changes either
 * row of a move under way ends that move, so a line turned back never stays hidden and never draws two copies. A line
 * that turns back, such as a step that reopens during its glide, starts at once from where its copy was drawn, not from its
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
  if (moves.size === 0 && state.holds.size === 0) restoreRows()
  else if (moves.size === 0) restoreLanded()
  if (moves.size > 0 || state.holds.size > 0) holdCleared()
  if ((moves.size > 0 || state.holds.size > 0) && !state.hasGlideStarted) {
    clearRows(els.filter(el => drawnRows.get(el.dataset.motion ?? '')?.track.state === 'entering'))
  }
  holdSlidingRows(els, changed, waitMs)
}

/** Ends every glide and every hold at once, so each line shows in its own row, where it rests. */
export function endLineMoves() {
  for (const move of [...moves]) move.end(false)
  dropHolds()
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

  const move = {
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
      if (moves.size === 0 && state.holds.size === 0) restoreRows()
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
