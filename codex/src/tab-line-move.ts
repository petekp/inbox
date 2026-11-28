import { lineMoveShare, LINE_MOVE_MS } from '../../core/view/row-motion'
import { otherListKey } from './tab-motion-keys'
import { drawnRows, tabState } from './tab-state'
import { later } from './tab-host'

/** A move under way: the keys of its two rows, and what ends it. */
type Move = { toKey: string; fromKey: string; end: () => void }

const moves = new Set<Move>()

const depthOf = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--depth')) || 0

/** Runs `read` with every running animation at its end, so a layout it reads is the one the draw settles to. */
function atRest<T>(read: () => T): T {
  const held = document.getAnimations().map(anim => ({ anim, at: anim.currentTime }))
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

/** Ends the fades an entering row still has, so it shows whole when the moving copy hands its place back. */
function finishFades(el: HTMLElement) {
  for (const anim of el.getAnimations({ subtree: true })) {
    const isFade =
      anim.effect instanceof KeyframeEffect && anim.effect.getKeyframes().some(k => k.opacity !== undefined)
    if (isFade && anim.effect?.getComputedTiming().endTime !== Infinity) anim.finish()
  }
}

type End = { el: HTMLElement; key: string }
type Pair = { to: End; from: End }
type Rest = { left: number; width: number; top: number }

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
  const rests = atRest(() =>
    pairs.map(pair => {
      const box = pair.to.el.getBoundingClientRect()
      return { left: box.left, width: box.width, top: box.top + window.scrollY }
    }),
  )
  const moving = pairs
    .map((pair, i) => ({
      pair,
      rest: rests[i] ?? null,
      top: rests[i]?.top ?? 0,
      fromTop: pair.from.el.getBoundingClientRect().top,
    }))
    .sort((a, b) => a.fromTop - b.fromTop)
  for (const line of longestRising(moving)) if (line.rest) moveLine(line.pair.to, line.pair.from, line.rest, waitMs)
}

function moveLine(to: End, from: End, rest: Rest, waitMs: number) {
  const fromDepth = depthOf(from.el)
  const toDepth = depthOf(to.el)
  const copy = to.el.cloneNode(true) as HTMLElement
  copy.removeAttribute('data-motion')
  copy.setAttribute('inert', '')
  copy.setAttribute('aria-hidden', 'true')
  copy.style.cssText +=
    ';position:absolute;margin:0;opacity:1;pointer-events:none;transform:none;height:auto;background:var(--bg)'
  const list = document.createElement('div')
  list.className = 'list'
  list.style.cssText = 'position:absolute;inset:0'
  list.appendChild(copy)
  const layer = document.createElement('div')
  layer.className = 'status-page'
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;padding:0;margin:0;background:none'
  layer.appendChild(list)
  document.body.appendChild(layer)
  to.el.style.visibility = 'hidden'
  from.el.style.visibility = 'hidden'
  const startedAt = Date.now() + waitMs
  const startTop = from.el.getBoundingClientRect().top + window.scrollY
  let isEnded = false

  const move: Move = {
    toKey: to.key,
    fromKey: from.key,
    end: () => {
      if (isEnded) return
      isEnded = true
      moves.delete(move)
      layer.remove()
      if (to.el.isConnected) finishFades(to.el)
      to.el.style.visibility = ''
      from.el.style.visibility = ''
    },
  }
  moves.add(move)
  later(move.end, waitMs + LINE_MOVE_MS + 100)
  const frame = () => {
    if (isEnded) return
    const share = lineMoveShare(Date.now() - startedAt)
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
