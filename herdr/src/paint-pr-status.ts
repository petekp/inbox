import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { Element } from 'gpui-kit'
import type { Button, PrBlock } from './blocks'
import { enterDelayMs } from '../../core/view/row-motion'
import { boxOpensAt, fadeEl } from './paint-parts'
import { sizeEl, springBox } from './paint-space'
import type { Paint } from './paint-theme'
import { PR_TAIL_PARTS, doesOf, prStatusHeight, prTailHeight, prTailId } from './pr-status'
import type { PrLine, PrTailPart } from './pr-status'
import { underId } from './under-line'
import type { UnderMotion } from './under-line'

/**
 * A line in a box whose height springs, as a PR block's or a stopped warning, so the lines under it move with its edge
 * as it comes and goes, and the box around it, the sum of its parts, never cuts them. The line fades in once its box is nearly open, and out while
 * its box holds, as `underMotion` says, then its box shuts. It fades so in a draw that takes heights at once too, as
 * while a newly shown tab forms, so a fetch then never swaps its words in one draw. `atRest` is the line the block
 * shows with no motion (`s` null). The
 * line measures under `key`, and its boxes take `name`, which follows the block's `springId`, so a block's copy keeps
 * the boxes its line had in the old place, and the block at its new place starts from new ones.
 */
export function lineBoxEl<L>(
  key: string,
  height: number | undefined,
  s: UnderMotion<L> | null,
  atRest: L | null,
  lineEl: (l: L) => Element | null,
  p: Paint,
  name = key,
): Element {
  const startsAtOf = (m: UnderMotion<L>) =>
    m.startsAt ?? boxOpensAt(p, `fit ${name}`, height, enterDelayMs(height ?? 0))
  const line = s === null ? (height === undefined ? atRest : null) : s.line
  const drawn = (line === null ? null : lineEl(line)) ?? div()
  const faded =
    s === null || s.opacity === null
      ? drawn.id(name)
      : fadeEl(drawn.id(name), name, s.opacity, { duration: s.fadeMs, startsAt: startsAtOf(s) }, p)

  return springBox(`fit ${name}`, height).child(sizeEl(key, p, faded))
}

/** A PR block's status line, which in a narrow pane its number leads, so it never comes or goes. */
export function prStatusEl(b: PrBlock, p: Paint, lineEl: (l: PrLine) => Element): Element {
  const m = p.motion.get(b.id)
  const isShown = (l: PrLine) => p.isNarrow || l.status !== null || l.unlisted.length > 0

  return lineBoxEl(
    underId(b.id),
    prStatusHeight(b, m, p),
    p.isNarrow ? null : (m?.status ?? null),
    b,
    l => (isShown(l) ? lineEl(l) : null),
    p,
    underId(m?.springId ?? b.id),
  )
}

/**
 * How a PR block draws each line under its status line. A button whose action goes takes no press, while one whose
 * action stays keeps taking presses as its line fades. `shown` draws a button that came into a line that stays, as it
 * fades in.
 */
type PrTailEls = {
  error: (text: string) => Element
  buttons: (buttons: Button[], isGoing: (b: Button) => boolean, shown: (b: Button, el: Element) => Element) => Element
  result: (f: NonNullable<PrBlock['feedback']>) => Element
}

/** The lines under a PR block's status line, each in its own box, as `lineBoxEl` draws them. */
export function prTailEls(b: PrBlock, p: Paint, els: PrTailEls): Element[] {
  const m = p.motion.get(b.id)
  const box = (part: PrTailPart) => {
    const key = prTailId(part, b.id)
    const name = prTailId(part, m?.springId ?? b.id)
    const height = prTailHeight(b, part, m, p)
    const t = m?.prTail ?? null
    if (part === 'error') return lineBoxEl(key, height, t?.error ?? null, b.error, els.error, p, name)
    if (part === 'buttons') {
      const atRest = b.buttons.length > 0 ? b.buttons : null
      const stays = new Set(b.buttons.map(doesOf))
      const isGoing = (x: Button) => !stays.has(doesOf(x))
      const shown = (x: Button, el: Element) => addedEl(x, el, t?.added ?? [], name, height, p)
      return lineBoxEl(key, height, t?.buttons ?? null, atRest, l => els.buttons(l, isGoing, shown), p, name)
    }
    return lineBoxEl(key, height, t?.result ?? null, b.feedback, els.result, p, name)
  }

  return PR_TAIL_PARTS.map(box)
}

/**
 * A button that came into a buttons line that stays, in a box of its own that fades in once the line's box, named
 * `fit name`, is nearly open, so a button that wraps the line to another never shows cut. A button at rest draws as it is.
 */
function addedEl(
  b: Button,
  el: Element,
  added: UnderMotion<string>[],
  name: string,
  height: number | undefined,
  p: Paint,
): Element {
  const u = added.find(a => a.line === doesOf(b))
  if (!u || u.opacity === null) return el
  const id = `status added ${name} ${b.id}`
  const startsAt = u.startsAt ?? boxOpensAt(p, `fit ${name}`, height, enterDelayMs(height ?? 0))
  const box = b.runsOutAt === undefined ? h_flex().flex_shrink_1().min_w(0) : h_flex().flex_none()

  return fadeEl(box.id(id).child(el), id, u.opacity, { duration: u.fadeMs, startsAt }, p)
}
