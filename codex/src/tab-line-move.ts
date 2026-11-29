import { ENTER_FADE_MS, LEAVE_FADE_MS, lineMoveShare, LINE_MOVE_MS } from '../../core/view/row-motion'
import { otherListKey } from './tab-motion-keys'
import { drawnRows, tabState } from './tab-state'
import { later } from './tab-host'

/** A move under way: the keys of its two rows, and what ends it. */
type Move = { toKey: string; fromKey: string; end: () => void }

const moves = new Set<Move>()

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

/**
 * The longest run of `tops` where each is below the one before it. A line out of that run would cross the others on
 * its way, so it stays out.
 */
function longestRising<T extends { top: number }>(items: T[]): Set<T> {
  const best = new Map<T, T[]>()
  let longest: T[] = []
  for (const [i, item] of items.entries()) {
    let run: T[] = []
    for (const before of items.slice(0, i)) {
      const beforeRun = best.get(before) ?? []
      if (before.top < item.top && beforeRun.length > run.length) run = beforeRun
    }
    const chain = [...run, item]
    best.set(item, chain)
    if (chain.length > longest.length) longest = chain
  }
  return new Set(longest)
}

/**
 * Moves each Status row that enters in this draw while the row for the same line in the other list leaves, such as a
 * subject Remove on the goal takes out of the goal's milestones, from the leaving row's box to the place it rests in
 * once the draw settles. The two rows read as one line. A copy of the entering row is drawn over the page at the
 * leaving row's box and, after `waitMs`, the wait of a block that leaves, moves on the height spring, its depth moving
 * with it, so its mark, text and tree lines travel together. The copy covers the rows it crosses. The rows themselves
 * stay hidden until it arrives. Lines that the other list sorts into a different order would cross on the way, so only
 * the longest run that keeps its order moves, and the rest enter and leave where they are. A draw that changes either
 * row of a move under way ends that move, so a line turned back never stays hidden and never draws two copies.
 */
export function moveLines(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
  for (const move of moves) if (changed.has(move.toKey) || changed.has(move.fromKey)) move.end()
  startLineMoves(els, changed, waitMs)
  if (moves.size > 0 || holds > 0) {
    holdCleared()
    clearRows(els.filter(el => drawnRows.get(el.dataset.motion ?? '')?.track.state === 'entering'))
  }
  holdSlidingRows(els, changed, waitMs)
}

function startLineMoves(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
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
      fromTop: pair.from.el.getBoundingClientRect().top,
    }))
    .sort((a, b) => a.fromTop - b.fromTop)
  const gliding = [...longestRising(moving)].filter(line => line.rest)
  const glidingEls = new Set(gliding.flatMap(line => [line.pair.to.el, line.pair.from.el]))
  const glideStart = performance.now() + Math.max(waitMs, LEAVE_FADE_MS)
  const crossed = new Set<HTMLElement>()
  for (const line of gliding) {
    if (!line.rest) continue
    const spanTop = Math.min(line.rest.top, line.fromTop + window.scrollY)
    const spanBottom = Math.max(line.rest.top, line.fromTop + window.scrollY) + line.rest.height
    for (const box of others) {
      const isCrossed = box.top < spanBottom && box.bottom > spanTop
      if (!glidingEls.has(box.el) && (isCrossed || box.isMoving)) crossed.add(box.el)
    }
  }
  clearRows(crossed)
  gliding.forEach((line, i) => {
    if (line.rest) moveLine(line.pair.to, line.pair.from, line.rest, glideStart, gliding.length - i)
  })
}

/** How far an entering row may be from the place it rests in before it waits there for the draw to settle. */
const SLIDE_HOLD_PX = 48

/** Draws that hold a sliding row out of sight, not yet over. */
let holds = 0

/**
 * Holds out of sight each row that enters far from the place it rests in, such as the lower list's rows while the
 * goal's space closes above them, and fades it in where it rests once the draw settles, so no row slides across the page.
 */
function holdSlidingRows(els: HTMLElement[], changed: ReadonlySet<string>, waitMs: number) {
  const entering = els.filter(el => {
    const key = el.dataset.motion
    return key !== undefined && changed.has(key) && drawnRows.get(key)?.track.state === 'entering'
  })
  if (entering.length === 0) return
  const nowTops = entering.map(el => el.getBoundingClientRect().top)
  const restTops = atRest(() => entering.map(el => el.getBoundingClientRect().top))
  const sliding = entering.filter((_, i) => Math.abs((restTops[i] ?? 0) - (nowTops[i] ?? 0)) > SLIDE_HOLD_PX)
  if (sliding.length === 0) return
  clearRows(sliding)
  holds++
  later(() => {
    holds--
    if (moves.size === 0 && holds === 0) restoreRows()
  }, waitMs + LINE_MOVE_MS)
}

/** The rows of the lines gliding now. They stay as they are, so a line shows whole when its copy hands its place back. */
const gliders = new Set<HTMLElement>()

/** The rows faded out of the way of the glides under way, with the fade that holds each at no opacity. */
const cleared = new Map<HTMLElement, Animation>()

/** Fades rows out of the way of the glides under way. Rows already cleared stay as they are. */
function clearRows(rows: Iterable<HTMLElement>) {
  for (const el of rows) {
    if (cleared.has(el) || gliders.has(el)) continue
    const isEntering = drawnRows.get(el.dataset.motion ?? '')?.track.state === 'entering'
    const keyframes = isEntering ? [{ opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }]
    cleared.set(el, el.animate(keyframes, { duration: LEAVE_FADE_MS, fill: 'forwards' }))
  }
}

/** The tree lines held at no opacity until the rows they join are restored: the pseudo-element that draws each, and its hold. */
const heldLines = new Map<HTMLElement, { pseudo: string; hold: Animation }>()

/** Whether the glides under way hold this row out of sight. */
export const isHeldRow = (el: HTMLElement) => cleared.has(el)

export const isHeldLine = (el: HTMLElement) => heldLines.has(el)

/** Holds an entering tree line out of sight with the rows it joins, until they are restored. */
export function holdLine(el: HTMLElement, pseudo: '::before' | '::after'): Animation {
  const keyframes = [{ opacity: 0 }, { opacity: 0 }]
  const hold = el.animate(keyframes, { duration: LEAVE_FADE_MS, fill: 'forwards', pseudoElement: pseudo })
  heldLines.set(el, { pseudo, hold })
  return hold
}

/** Puts each cleared row's hold on top again, since a fade this draw started on a cleared row would otherwise show it. */
function holdCleared() {
  for (const [el, out] of cleared) {
    out.cancel()
    cleared.set(el, el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: LEAVE_FADE_MS, fill: 'forwards' }))
  }
}

/** Fades the cleared rows back in once no glide is under way. */
function restoreRows() {
  for (const [el, out] of cleared) {
    out.cancel()
    if (!el.isConnected) continue
    const isEntering = drawnRows.get(el.dataset.motion ?? '')?.track.state === 'entering'
    if (isEntering) for (const anim of el.getAnimations()) if (isOpacityFade(anim)) anim.cancel()
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS })
  }
  cleared.clear()
  for (const [el, { pseudo, hold }] of heldLines) {
    hold.cancel()
    if (el.isConnected && !el.matches('.connector-leaving, .arm-leaving')) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS, pseudoElement: pseudo })
    }
  }
  heldLines.clear()
}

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
function moveLine(to: End, from: End, rest: Rest, startedAt: number, stack: number) {
  const fromDepth = depthOf(from.el)
  const toDepth = depthOf(to.el)
  const copy = to.el.cloneNode(true) as HTMLElement
  copy.removeAttribute('data-motion')
  copy.setAttribute('inert', '')
  copy.setAttribute('aria-hidden', 'true')
  copy.style.cssText +=
    ';position:absolute;margin:0;opacity:1;pointer-events:none;transform:none;height:auto;background:var(--bg)'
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
  to.el.style.visibility = 'hidden'
  from.el.style.visibility = 'hidden'
  const startTop = from.el.getBoundingClientRect().top + window.scrollY
  let isEnded = false

  const move: Move = {
    toKey: to.key,
    fromKey: from.key,
    end: () => {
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
      if (moves.size === 0 && holds === 0) restoreRows()
    },
  }
  moves.add(move)
  gliders.add(to.el).add(from.el)
  later(move.end, Math.max(0, startedAt - performance.now()) + LINE_MOVE_MS + 100)
  const frame = (now = performance.now()) => {
    if (isEnded) return
    const share = lineMoveShare(now - startedAt)
    if (tabState.isDisposed || !to.el.isConnected || share >= 1) return move.end()
    const from0 = startTop - window.scrollY
    const restTop = rest.top - window.scrollY
    copy.style.left = `${rest.left}px`
    copy.style.width = `${rest.width}px`
    copy.style.top = `${from0 + (restTop - from0) * share}px`
    copy.style.setProperty('--depth', String(fromDepth + (toDepth - fromDepth) * share))
    requestAnimationFrame(frame)
  }
  frame()
}
