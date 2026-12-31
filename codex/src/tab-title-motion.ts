import {
  ENTER_FADE_MS,
  enterDelayMs,
  LEAVE_FADE_MS,
  SLIDE_PX,
  titleChange,
  titleSwapMs,
} from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import {
  fade,
  fadeLower,
  fadeShown,
  glide,
  glides,
  isFadingOut,
  isRunning,
  lowerShown,
  springOf,
  stopFadeOut,
  stopLower,
  stopLowerOut,
  waitLeftMs,
} from './tab-glide'
import { lowerTop, TITLE } from './tab-title-forms'

/**
 * A row's line. While the row opens or closes it draws the title, wrapped as the open row's is, with its after-label,
 * so its height can glide between the closed title's and the open one's. The line clips while it glides.
 */
export const LINE = '.line'

/**
 * A row's own line, and not the lines of the rows inside it, as in a PR block, nor the line of the form a row leaves,
 * drawn over the form it takes. A settled row's line has one form and no motion of its own.
 */
const OWN_LINE = ':scope > .row:not(.settled) > .content > .line'

const fullOf = (line: HTMLElement) => line.querySelector<HTMLElement>(':scope > .text:not(.short)')

/**
 * A row's title while its line moves: `full` is the title as the open row draws it, in flow, and `short` the same text
 * cut to the closed row's lines, over the first lines of `full`. Only one of them shows at a time.
 */
type MovingTitle = { full: HTMLElement; short: HTMLElement }

function titleOf(line: HTMLElement): MovingTitle | null {
  const full = fullOf(line)
  const short = line.querySelector<HTMLElement>(':scope > .text.short')

  return full && short ? { full, short } : null
}

/** Where the lines of a title that its closed form lacks start, in px from its top, or null when it lacks none. */
function lowerTopOf({ full, short }: MovingTitle): number | null {
  const [whole, clamped] = [full, short].map(text => text.querySelector<HTMLElement>(TITLE))

  return whole && clamped ? lowerTop(full, whole, clamped) : null
}

/**
 * Changes a title from its closed form to its open form `opensAt` ms from now, or back, as `titleChange` times it, or in
 * one draw when not `isFaded`. Only the lines its closed form lacks fade, from the opacity they show now, so a fade that
 * turns back never blinks. A status after a title that has such lines draws in another place in each form. The closed
 * form's goes before its title does, and comes once its title shows.
 */
function swapTitle(title: MovingTitle, isOpen: boolean, opensAt: number, isFaded = true) {
  const { full, short } = title
  const { upperAt, lower } = titleChange(isOpen, opensAt)
  const swapsAt = isFaded ? upperAt : 0
  const fullShown = fadeShown(full) ?? (isOpen ? 0 : 1)
  const shortShown = fadeShown(short) ?? (isOpen ? 1 : 0)
  const cut = lowerTopOf(title)
  fade(full, fullShown, isOpen ? 1 : 0, 0, !isOpen, false, swapsAt)
  fade(short, shortShown, isOpen ? 0 : 1, 0, true, false, swapsAt)
  const statuses = statusesOf(short).filter(part => isOpen || !part.matches('.open-only'))
  if (cut === null) {
    stopLower(full)
    statuses.forEach(stopFadeOut)
    return
  }
  const from = lowerShown(full) ?? fullShown
  fadeLower(full, cut, from, lower.to, isFaded ? lower.ms : 0, !isOpen, isFaded ? lower.delayMs : 0)
  for (const part of statuses) {
    const shown = fadeShown(part) ?? shortShown
    if (isOpen) fade(part, shown, 0, LEAVE_FADE_MS, true, false, Math.max(0, swapsAt - LEAVE_FADE_MS))
    else fade(part, shown, 1, ENTER_FADE_MS, false, false, shortShown > 0.5 ? 0 : swapsAt)
  }
}

/**
 * Starts an opening row's title move, after `delay` ms. The line moves from the closed title's height to the open
 * title's, with the title in its closed form, and the title takes its open form once the line comes to rest
 * (`titleSwapMs`). A line that was held or gliding, as when the open turns a close back, moves from where it was,
 * `held`, and may shrink to the open title's height. A line already at the open title's height shows the open form at once.
 */
export function openTitle(el: HTMLElement, delay: number, held: SpringState | null) {
  const line = el.querySelector<HTMLElement>(OWN_LINE)
  const title = line && titleOf(line)
  if (!line || !title) return
  glides.get(line)?.anim.cancel()
  const to = line.getBoundingClientRect().height
  const from: SpringState = held ?? { x: Math.min(title.short.getBoundingClientRect().height, to), v: 0 }
  const isAtOpen = Math.abs(to - from.x) < 0.5 && Math.abs(from.v) * FRAME_MS < 0.5
  const shows = isAtOpen ? 0 : delay + titleSwapMs(to, glide(line, 'height', from, to, false, false, delay))
  for (const part of aftersOf(line))
    if (fadeShown(part) !== null) fade(part, fadeShown(part) ?? 0, 1, ENTER_FADE_MS, false, false, shows)
  if (isAtOpen) {
    if (fadeShown(title.full) !== null) swapTitle(title, true, 0)
    return
  }
  swapTitle(title, true, shows)
}

/** The statuses a closing row's line draws only while it draws its open form, in both forms of its title. */
const openAftersOf = (line: HTMLElement) => [...line.querySelectorAll<HTMLElement>(':scope > .text > .open-only')]

/** The status parts of one form of a row's title. */
const statusesOf = (text: HTMLElement) => [...text.querySelectorAll<HTMLElement>(':scope > .part:not(.title-part)')]

/** The status parts of a row's line, in both forms of its title. */
const aftersOf = (line: HTMLElement) =>
  [...line.querySelectorAll<HTMLElement>(':scope > .text')].flatMap(text => statusesOf(text))

/** Whether a closing row's line draws a status only its open form has, which the closed line `to` px tall lacks room for. */
function dropsOpenAfter(line: HTMLElement, to: number): boolean {
  const short = line.querySelector<HTMLElement>(':scope > .text.short')
  const needs = short ? short.getBoundingClientRect().height : 0

  return openAftersOf(line).length > 0 && needs - to >= 0.5
}

/** The height a closing row's line comes to rest at, given its closed title's height `to`. */
export function closedLineHeight(line: HTMLElement, to: number): number {
  const title = titleOf(line)

  return title && !dropsOpenAfter(line, to) ? Math.max(to, title.short.getBoundingClientRect().height) : to
}

/**
 * Starts a closing row's title move, from the line's height `from` to the closed title's height `to`. The lines
 * the closed title lacks fade out while the line holds its height, as the row's panel does, then the title takes its
 * closed form, and the line shrinks after `delay` ms, with its row. A line that holds too briefly for the fade takes the
 * closed form at once. A title the closed form shows whole keeps its full form, unless an open it turns back had hidden
 * it. A status only the open form draws, which the closed line has no room for, fades out with the title's lower lines,
 * or goes at once with them, so the shrinking line never cuts it. Returns the height the line comes to rest at, `end`,
 * and where its spring starts, `start`.
 */
export function closeTitle(
  line: HTMLElement,
  from: SpringState,
  to: number,
  delay: number,
): { end: number; start: SpringState } {
  const title = titleOf(line)
  const isFaded = delay >= LEAVE_FADE_MS
  const isAfterDropped = dropsOpenAfter(line, to)
  if (isAfterDropped)
    for (const part of openAftersOf(line)) fade(part, fadeShown(part) ?? 1, 0, isFaded ? LEAVE_FADE_MS : 0, true)
  const end = closedLineHeight(line, to)
  if (title && (from.x - end >= 0.5 || fadeShown(title.full) !== null)) swapTitle(title, false, 0, isFaded)
  const start = glide(line, 'height', from, end, true, false, delay)

  return { end, start }
}

/** A box that grows from `from` to `to` after `delay` ms, such as a closing row or its line. */
type Growth = { box: HTMLElement; from: SpringState; to: number; delay: number }

/**
 * Fades in each status of a closing row's line that a box grows to hold, as a press's status that joins it on a line
 * of its own, once every such box has passed the status's text, so no growing edge cuts it. A status every box already
 * holds stays as it shows, and so does one fading out.
 */
export function showGrownAfters(line: HTMLElement, growths: Growth[]) {
  for (const part of aftersOf(line)) {
    if (part.getClientRects().length === 0 || isFadingOut(part)) continue
    const waits = growths.flatMap(({ box, from, to, delay }) => {
      const bottom = part.getBoundingClientRect().bottom - box.getBoundingClientRect().top
      if (to - from.x < 0.5 || bottom - from.x < 0.5) return []

      return [delay + enterDelayMs(to, from, Math.min(SLIDE_PX / 2, Math.max(0, to - bottom)))]
    })
    if (waits.length > 0) fade(part, fadeShown(part) ?? 0, 1, ENTER_FADE_MS, false, false, Math.max(...waits))
  }
}

/**
 * Lets go of a line held or gliding, once its row's state is no longer `closing`, so the row measures its natural
 * height. A row whose close has ended takes the closed form's height, with its meta, at once, since its own height
 * already holds that space, and shows the full title. `showClosedLine` fades in what the close hid. While the row
 * opens, it returns where the line was, so `openTitle` moves on from there. Null when the row holds no line, or the line was at rest.
 */
export function releaseLine(el: HTMLElement, isOpening: boolean): SpringState | null {
  const line = el.querySelector<HTMLElement>(OWN_LINE)
  const full = line && fullOf(line)
  if (full && !isOpening) {
    stopLowerOut(full)
    for (const el of [full, ...aftersOf(line)]) stopFadeOut(el)
  }
  const was = line && glides.get(line)
  if (!line || !was || was.anim.playState === 'idle') return null
  const held = springOf(line, line.getBoundingClientRect().height)
  was.anim.cancel()

  return isOpening ? held : null
}

/**
 * The status a row's line shows after its title: of those it draws for its open and closed forms, the one shown, and
 * not one a close fades out.
 */
const afterOf = (line: HTMLElement) =>
  [...line.querySelectorAll<HTMLElement>(':scope > .text:not(.short) .after')].find(
    a => a.getClientRects().length > 0 && !isFadingOut(a.closest<HTMLElement>('.part') ?? a),
  ) ?? null

/** A row's line before a draw: where its height is, the status it showed after its title, and whether it closed. */
export type DrawnLine = { el: HTMLElement; from: SpringState; after: string | null; isClosing: boolean }

export function drawnLine(el: HTMLElement): DrawnLine | null {
  const line = el.querySelector<HTMLElement>(OWN_LINE)
  if (!line) return null

  return {
    el: line,
    from: springOf(line, line.getBoundingClientRect().height),
    after: afterOf(line)?.textContent ?? null,
    isClosing: line.closest('.row')?.classList.contains('closing') === true,
  }
}

/**
 * Fades in what a row's line shows once its close has ended and the close hid: its meta line, such as a review
 * thread's place, and a status after its title it did not show before. Each waits until the row has nearly grown to
 * hold it, when the row still grows.
 */
export function showClosedLine(el: HTMLElement, was: DrawnLine) {
  const line = el.querySelector<HTMLElement>(OWN_LINE)
  if (!line || line !== was.el) return
  const g = glides.get(el)
  const isGrowing = g !== undefined && g.size === 'height' && isRunning(g.anim) && g.to > g.from.x
  const delay = isGrowing ? waitLeftMs(el) + enterDelayMs(g.to, springOf(el, el.getBoundingClientRect().height)) : 0
  const after = afterOf(line)
  const isAfterNew = after !== null && after.textContent !== was.after
  const parts = [
    line.querySelector<HTMLElement>(':scope > .meta'),
    isAfterNew ? after.closest<HTMLElement>('.part') : null,
  ]
  for (const part of parts) if (part) fade(part, 0, 1, ENTER_FADE_MS, false, false, delay)
}

/**
 * Glides a resting row's line to its new height, as when a status after its title wraps to a line of its own, so the
 * lines under it move with the row's edge as the row glides `rowMove` px to its new height. A status the line did not
 * draw before fades in once the line has nearly grown to hold it. A line whose move the row's does not take in, as when
 * a closed row's Holds up line moves into it from under it, takes its height at once.
 */
export function glideLine(el: HTMLElement, was: DrawnLine | null, rowMove: number) {
  const line = el.querySelector<HTMLElement>(OWN_LINE)
  if (!line || !was || was.el !== line) return
  glides.get(line)?.anim.cancel()
  const to = line.getBoundingClientRect().height
  const { from } = was
  const move = to - from.x
  const isTakenIn = move * rowMove > 0 && Math.abs(rowMove) + 0.5 >= Math.abs(move)
  if (!isTakenIn && Math.abs(from.v) * FRAME_MS < 0.5) return
  glide(line, 'height', from, to)
  const after = afterOf(line)
  const part = after?.closest<HTMLElement>('.part')
  if (part && to > from.x && after?.textContent !== was.after)
    fade(part, 0, 1, ENTER_FADE_MS, false, false, enterDelayMs(to, from))
}

/**
 * Runs `measure` with every glide inside `el` at its end, a line's or a block's, such as a press line growing in, then
 * puts each back, so `el` measures the height it comes to rest at.
 */
export function atEndGlides<T>(el: HTMLElement, measure: () => T): T {
  const running = [...el.querySelectorAll<HTMLElement>(`${LINE}, [data-motion]`)].flatMap(inner => {
    const g = glides.get(inner)

    return g && isRunning(g.anim) ? [g.anim] : []
  })
  const times = running.map(a => a.currentTime)
  running.forEach(a => (a.currentTime = a.effect?.getComputedTiming().endTime ?? 0))
  const result = measure()
  running.forEach((a, i) => (a.currentTime = times[i] ?? 0))

  return result
}
