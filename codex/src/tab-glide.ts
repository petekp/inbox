import { ENTER_FADE_MS, enterDelayMs, slideOffset } from '../../core/view/row-motion'
import { FRAME_MS, springFrames, springStep } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import { tabState, animations } from './tab-state'

export const FADE_EASING = 'ease-out'

type Size = 'height' | 'width'

/**
 * Times the rest of a faint hold again for a height move that replaces the one it was timed to: from where the new
 * move's spring `start`s, toward `to`, after `delay` ms. False once the content it holds no longer holds faint.
 */
type FaintRetime = (start: SpringState, to: number, delay: number) => boolean

/**
 * A size move under way: where its spring started, where it goes, how long it waits to start, when that wait ends as a
 * `Date.now()` time, and the animation that plays it. An element that comes or goes also scales its vertical padding
 * and top margin with its height, so it truly grows from and shrinks to no height. `faint` re-times the content that
 * holds faint until the space is nearly open (`holdFaintWith`).
 */
export type Glide = {
  size: Size
  from: SpringState
  to: number
  delay: number
  startsAt: number
  anim: Animation
  scalesEdges: boolean
  faint: FaintRetime[]
}

export const glides = new WeakMap<HTMLElement, Glide>()

/** Every animation `play` made, with the element it moves. */
const played = new WeakMap<Animation, HTMLElement>()

/** Size moves under way. Each clips its element while it plays, so the moving edge cuts its content cleanly. */
const sizeMoves = new WeakSet<Animation>()

/**
 * Plays an animation on `el`. A size move clips the element while it plays. A fade does not, so strokes drawn past
 * the element's box, such as a tree's lines left of a row's panel, fade with it rather than vanish.
 */
export function play(el: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions, isSize = false): Animation {
  if (isSize) el.style.overflow = 'clip'
  const a = el.animate(frames, timing)
  animations.add(a)
  played.set(a, el)
  if (isSize) sizeMoves.add(a)
  const done = () => {
    animations.delete(a)
    if (tabState.isDisposed) return
    if (!el.getAnimations().some(b => sizeMoves.has(b))) el.style.overflow = ''
  }
  a.onfinish = done
  a.oncancel = done

  return a
}

/**
 * Ends every move and lets go of what one holds once it is over, such as the title a closing row hides, so each element
 * shows as its style draws it. The list of a fold that shuts (`data-closing`) goes on, since a timer takes it away.
 */
export function endMoves() {
  for (const a of document.body.getAnimations({ subtree: true })) {
    const el = played.get(a)
    if (!el || el.closest('[data-closing]')) continue
    a.cancel()
    el.style.maskImage = ''
    if (slides.has(el)) el.style.pointerEvents = ''
  }
}

export const isRunning = (a: Animation | undefined) => a?.playState === 'running'

/** Whether an element's glide is moving now, past any wait it started with. */
export function isUnderWay(el: HTMLElement): boolean {
  const g = glides.get(el)

  return g !== undefined && isRunning(g.anim) && Number(g.anim.currentTime ?? 0) >= g.delay
}

/** How long an element's glide still waits to start, in ms: 0 for an element with no glide, or one under way. */
export function waitLeftMs(el: HTMLElement): number {
  const g = glides.get(el)

  return g !== undefined && isRunning(g.anim) ? Math.max(0, g.startsAt - Date.now()) : 0
}

/**
 * Whether an element's height, at `from`, glides toward a height it is still short of by more than an entering block
 * waits for before its content fades in (`enterDelayMs`).
 */
export function isOpeningShort(el: HTMLElement, from: SpringState): boolean {
  const g = glides.get(el)

  return g !== undefined && g.size === 'height' && isRunning(g.anim) && enterDelayMs(g.to, from) > 0
}

/** Whether an element's running glide scales its padding and top margin with its height, as one that comes or goes. */
export function isScalingEdges(el: HTMLElement): boolean {
  const g = glides.get(el)

  return g !== undefined && isRunning(g.anim) && g.scalesEdges
}

/** Where an element's size is and how fast it moves, from its glide, or `size` at rest without one. */
export function springOf(el: HTMLElement, size: number): SpringState {
  const g = glides.get(el)
  if (!g || !isRunning(g.anim)) return { x: size, v: 0 }
  const ms = Number(g.anim.currentTime ?? 0) - g.delay

  return ms < 0 ? { x: g.from.x, v: 0 } : springStep(g.from, g.to, ms)
}

const EDGES = ['paddingTop', 'paddingBottom', 'marginTop'] as const

/** One keyframe per spring frame. Edges, when given, scale with the height's share of `full`. */
function sizeFrames(size: Size, xs: number[], edges: number[] | null, full: number): Keyframe[] {
  return xs.map(x => {
    const frame: Keyframe = { [size]: `${x}px` }
    if (edges) {
      const share = full > 0 ? Math.min(1, Math.max(0, x / full)) : 0
      EDGES.forEach((edge, i) => (frame[edge] = `${(edges[i] ?? 0) * share}px`))
    }

    return frame
  })
}

/**
 * Moves an element's size on the spring from `from` to `to`, after `delay` ms. `hold` keeps it at `to` once there,
 * until released. `comesOrGoes` marks an element growing in from nothing or shrinking away, or one that was when this
 * move restarts it. A move that takes over one under way, `from` moving with no wait, starts at the time of the frame
 * `from` was read at, so it goes on at its speed. Started from the next frame, it would draw `from` twice. A move that
 * waits holds `from` still while it waits, so it starts from rest. Returns where its spring starts.
 */
export function glide(
  el: HTMLElement,
  size: Size,
  from: SpringState,
  to: number,
  hold = false,
  comesOrGoes = false,
  delay = 0,
): SpringState {
  const was = glides.get(el)
  const scalesEdges = size === 'height' && (comesOrGoes || isScalingEdges(el))
  was?.anim.cancel()
  const style = scalesEdges ? getComputedStyle(el) : null
  const edges = style ? EDGES.map(edge => parseFloat(style[edge]) || 0) : null
  const start = delay > 0 ? { x: from.x, v: 0 } : from
  const xs = springFrames(start, to)
  if (xs.length < 2) xs.push(to)
  const anim = play(
    el,
    sizeFrames(size, xs, edges, Math.max(from.x, to)),
    {
      duration: (xs.length - 1) * FRAME_MS,
      delay,
      easing: 'linear',
      fill: fillOf(hold, delay),
    },
    true,
  )
  if (delay === 0 && from.v !== 0) anim.startTime = el.ownerDocument.timeline.currentTime
  const isGrowing = size === 'height' && to - start.x >= 0.5
  const faint = isGrowing ? (was?.faint ?? []).filter(retime => retime(start, to, delay)) : []
  glides.set(el, { size, from: start, to, delay, startsAt: Date.now() + delay, anim, scalesEdges, faint })

  return start
}

/**
 * Ties content that holds faint while `el`'s space grows to the height move under way. A later draw can restart that
 * move, as when a press's reply draws its line again before the move's first frame, which starts it over from where it
 * is. The hold then ends by the new move, through `retime`, so the content never fades to full while the edge still
 * cuts it. A move that shrinks the space drops it.
 */
export function holdFaintWith(el: HTMLElement, retime: FaintRetime) {
  glides.get(el)?.faint.push(retime)
}

/**
 * How far the height moves under way still carry `el` and the end of the page, in px, once each comes to rest. A move
 * inside another is left out, since the outer one sets the space both take.
 */
export function heightMovesLeft(el: Element): { above: number; page: number } {
  const moving = [...animations].flatMap(a => {
    const target = isRunning(a) && a.effect instanceof KeyframeEffect ? a.effect.target : null
    const g = target instanceof HTMLElement ? glides.get(target) : undefined

    return target && g?.anim === a && g.size === 'height' ? [{ target, to: g.to }] : []
  })
  const left = { above: 0, page: 0 }
  for (const { target, to } of moving) {
    if (moving.some(m => m.target !== target && m.target.contains(target))) continue
    const change = to - target.getBoundingClientRect().height
    left.page += change
    const isAbove =
      !target.contains(el) && Boolean(target.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (isAbove) left.above += change
  }

  return left
}

/** The bottom of the lowest text drawn in `node`, or -Infinity when it draws none. */
function textBottom(node: Node, range: Range): number {
  if (node.nodeType !== node.TEXT_NODE)
    return Math.max(-Infinity, ...[...node.childNodes].map(child => textBottom(child, range)))
  if (!node.textContent?.trim()) return -Infinity
  range.selectNodeContents(node)
  const box = range.getBoundingClientRect()

  return box.height > 0 ? box.bottom : -Infinity
}

/**
 * How far an element's bottom edge sits below the last text or control it draws, in px. Infinity when it draws
 * neither, since a moving edge can cut nothing in it.
 */
export function spaceUnder(el: HTMLElement): number {
  const controls = [...el.querySelectorAll('button, input, textarea, select')].map(c => c.getBoundingClientRect())
  const bottom = Math.max(
    textBottom(el, el.ownerDocument.createRange()),
    ...controls.filter(c => c.height > 0).map(c => c.bottom),
  )

  return bottom === -Infinity ? Infinity : Math.max(0, el.getBoundingClientRect().bottom - bottom)
}

/** An element's opacity: full unless an animation fades it. */
export function opacityOf(el: HTMLElement): number {
  const opacity = parseFloat(getComputedStyle(el).opacity)

  return el.getAnimations().length > 0 && !Number.isNaN(opacity) ? opacity : 1
}

/** A fade under way, and the opacity it goes to. */
const fades = new WeakMap<HTMLElement, { from: number; to: number; anim: Animation }>()

/** Elements that enter, leave or fold: their fades also slide them, so a fade that restores one slides it back. */
const slides = new WeakSet<HTMLElement>()

const frameOf = (opacity: number, slides: boolean): Keyframe =>
  slides ? { opacity, transform: `translateY(${slideOffset(opacity)}px)` } : { opacity }

/** A move that waits draws its first frame while it waits, and one that holds keeps its last. */
const fillOf = (hold: boolean, delay: number): FillMode =>
  hold && delay > 0 ? 'both' : hold ? 'forwards' : delay > 0 ? 'backwards' : 'none'

export function fade(
  el: HTMLElement,
  from: number,
  to: number,
  ms: number,
  hold = false,
  slide = false,
  delay = 0,
  isEasedIn = false,
): Animation {
  fades.get(el)?.anim.cancel()
  if (slide) slides.add(el)
  const isSliding = slides.has(el)
  if (isSliding) el.style.pointerEvents = to === 0 ? 'none' : ''
  const anim = play(el, [frameOf(from, isSliding), frameOf(to, isSliding)], {
    duration: ms,
    delay,
    easing: isEasedIn ? 'ease-in' : FADE_EASING,
    fill: fillOf(hold, delay),
  })
  fades.set(el, { from, to, anim })
  return anim
}

/** The animation of an element's fade, while one has drawn it since its last cancel. */
export function fadeOf(el: HTMLElement): Animation | null {
  const f = fades.get(el)

  return f && f.anim.playState !== 'idle' ? f.anim : null
}

/** The opacity an element's fade draws now, or null when no fade has drawn it since its last cancel. */
export function fadeShown(el: HTMLElement): number | null {
  const f = fades.get(el)
  const opacity = parseFloat(getComputedStyle(el).opacity)

  return f && f.anim.playState !== 'idle' && !Number.isNaN(opacity) ? opacity : null
}

/** Ends a fade out that holds, so the element shows as its style draws it. */
export function stopFadeOut(el: HTMLElement) {
  const f = fades.get(el)
  if (f?.to === 0) f.anim.cancel()
}

/** The fades of titles' lower lines, by the element whose lines they fade, with where those start and what they go to. */
const lowerFades = new WeakMap<HTMLElement, { cut: number; to: number; anim: Animation }>()

/** Lines of an element that start `cut` px below its top, and how much of them shows. */
export type LowerLines = { cut: number; lower: number }

/**
 * Fades the lines of `el` that start `cut` px below its top, its lower lines, from `from` to `to`, after `delay` ms.
 * The lines above them show whole. A fade that `hold`s keeps its last frame. `dimmed` lines further down, which another
 * fade had partly faded, show at that share of the fade.
 */
export function fadeLower(
  el: HTMLElement,
  cut: number,
  from: number,
  to: number,
  ms: number,
  hold = false,
  delay = 0,
  dimmed: LowerLines = { cut, lower: 1 },
) {
  lowerFades.get(el)?.anim.cancel()
  const dimmedAt = Math.max(cut, dimmed.cut)
  const lines = `rgb(0 0 0 / var(--lower)) ${cut}px ${dimmedAt}px`
  el.style.maskImage = `linear-gradient(#000 ${cut}px, ${lines}, rgb(0 0 0 / calc(var(--lower) * ${dimmed.lower})) ${dimmedAt}px)`
  const frames = [from, to].map(lower => ({ '--lower': lower }))
  const anim = play(el, frames, { duration: ms, delay, easing: FADE_EASING, fill: fillOf(hold, delay) })
  lowerFades.set(el, { cut, to, anim })
  const isLast = () => lowerFades.get(el)?.anim === anim
  if (!hold)
    anim.finished.then(
      () => isLast() && stopLower(el),
      () => {},
    )
}

/** The lower lines a fade of `el` draws now, or null when none has drawn them since its last cancel. */
export function lowerLines(el: HTMLElement): LowerLines | null {
  const f = lowerFades.get(el)
  const lower = parseFloat(getComputedStyle(el).getPropertyValue('--lower'))

  return f && f.anim.playState !== 'idle' && !Number.isNaN(lower) ? { cut: f.cut, lower } : null
}

/** The opacity a fade draws `el`'s lower lines at now, or null when none has drawn them since its last cancel. */
export const lowerShown = (el: HTMLElement): number | null => lowerLines(el)?.lower ?? null

/** Ends any fade of `el`'s lower lines, so they show whole. */
export function stopLower(el: HTMLElement) {
  lowerFades.get(el)?.anim.cancel()
  el.style.maskImage = ''
}

/** Ends a fade that takes `el`'s lower lines out, or holds them out, so they show whole. A fade in goes on. */
export function stopLowerOut(el: HTMLElement) {
  if (lowerFades.get(el)?.to === 0) stopLower(el)
}

/**
 * Fades `el`'s `pseudo` in on `row`'s fade in, from the opacity that fade starts at and at the point it has reached,
 * so a connector drawn as a pseudo-element shows as the row it joins does. With no row fading in, it fades in over
 * `ENTER_FADE_MS` from now.
 */
export function fadePseudoWith(el: HTMLElement, pseudo: string, row: HTMLElement | undefined): Animation {
  const f = row ? fades.get(row) : undefined
  const anim = f?.anim
  const timing = anim?.effect?.getTiming()
  const delay = Number(timing?.delay ?? 0)
  const a = play(el, [{ opacity: f?.from ?? 0 }, { opacity: 1 }], {
    pseudoElement: pseudo,
    duration: Number(timing?.duration ?? ENTER_FADE_MS),
    delay,
    easing: FADE_EASING,
    fill: fillOf(false, delay),
  })
  const reached = anim?.currentTime
  if (reached !== null && reached !== undefined) a.currentTime = reached

  return a
}

/** Whether a fade takes the element out now, or has taken it out and holds it there. */
export const isFadingOut = (el: HTMLElement) => {
  const f = fades.get(el)
  const fill = f?.anim.effect?.getTiming().fill
  const isHeld = f?.anim.playState === 'finished' && (fill === 'forwards' || fill === 'both')

  return f !== undefined && f.to === 0 && (isRunning(f.anim) || isHeld)
}

/** Whether a fade brings the element in now, to full or to the faint opacity it holds until its space is nearly open. */
export const isComingIn = (el: HTMLElement) => {
  const f = fades.get(el)

  return f !== undefined && f.to > 0 && isRunning(f.anim)
}

export const isFadingIn = (el: HTMLElement) => {
  const f = fades.get(el)

  return f !== undefined && f.to === 1 && isRunning(f.anim)
}
