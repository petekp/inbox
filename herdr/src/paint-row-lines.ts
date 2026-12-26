import { ENTER_FADE_MS, FAINT_OPACITY, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import type { Color, Element } from 'gpui-kit'
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { BodyLine, Button, RowBlock, Tone } from './blocks'
import { HOLD_MS } from './block-glide'
import { isStatusUnder } from './held-line'
import { addedAt, bodyKey } from './body-lines'
import {
  addedStatusId,
  statusLineId,
  aboveId,
  aboveLineId,
  addedAboveId,
  addedAboveLineId,
  addedId,
  addedLinesId,
  panelId,
} from './heights'
import { droppedId, droppedLinesId } from './heights'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { sizeEl, springBox } from './paint-space'
import type { RowMotion } from './motion'
import { boxOpensAt, buttonsEl, fadedLabel, fadeEl } from './paint-parts'
import { MIN_TEXT_COLUMN_PT } from '../../core/view/layout'
import { settledLine } from '../../core/view/settled-line'
import { TIMED_W } from './paint-timer'
import { INSET, MARK_W, TEXT_PILL_PAD_X } from './paint-theme'
import type { Paint } from './paint-theme'
import { resultTintOf } from './paint-title-tint'
import { trunkEl } from './paint-tree'

/**
 * A line a row draws between its title and its panel. `isStatus` marks the row's status or held line, which sits in a
 * box of its own. `color` draws it in place of its tone while its tint lasts.
 */
type TitleLine = {
  text: string
  tone: Tone
  color: Color | null
  isHidden?: boolean
  leftAt?: number
  cameAt?: number
  isAgain?: boolean
  isSwapped?: boolean
  isStatus?: true
  /** The settled form whose label this is. Its Undo or Cancel ends the line. */
  settled?: RowBlock
  /** The text takes one line, cut with an ellipsis. */
  isOneLine?: boolean
}

/** Where a settled row's Undo or Cancel goes, by the rule every look shares. */
const settledLineOf = (p: Paint) =>
  settledLine(p.rowTextRoom, { button: TIMED_W, gap: INSET, minResult: MIN_TEXT_COLUMN_PT })

/** The lines a row's form draws between its title and its panel: its settled label, a status after the title, its held line. */
const linesOf = (r: RowBlock, p: Paint): TitleLine[] => [
  ...(r.settled
    ? [
        {
          text: r.settled.label,
          tone: 'muted' as const,
          color: null,
          settled: r,
          isOneLine: !settledLineOf(p).isButtonUnder,
        },
      ]
    : []),
  ...(r.feedback && !isStatusUnder(r) && !r.isLineWaiting
    ? [
        {
          ...r.feedback,
          color: resultTintOf(r.id, r.feedback, p),
          cameAt: r.lineCameAt,
          isAgain: r.isLineAgain,
          isSwapped: r.isLineSwapped,
          isStatus: true as const,
        },
      ]
    : []),
  ...(r.heldLine
    ? [
        {
          ...r.heldLine,
          color: resultTintOf(r.id, r.heldLine, p),
          cameAt: r.lineCameAt,
          isAgain: r.isLineAgain,
          isSwapped: r.isLineSwapped,
          isStatus: true as const,
        },
      ]
    : []),
]

/** Whether a settled row draws `b` with its label, as its Undo or Cancel, and not in its panel. */
export const isOnSettledLine = (b: Button): boolean => b.runsOutAt !== undefined

/**
 * A settled label's line, `el`, with its row's Undo or Cancel at the line's end, where the ages end, or under the label
 * where `settledLine` puts it. The button is as tall as a line, so it adds no height beside the label. A quiet button's
 * label ends where a pill would, with its padding past it.
 */
export function settledLineEl(el: Element, r: RowBlock, above: number, p: Paint, isInert: boolean): Element {
  const buttons = r.buttons.filter(isOnSettledLine)
  if (buttons.length > 0 && settledLineOf(p).isButtonUnder)
    return v_flex()
      .child(el)
      .child(buttonsEl(buttons, p, r.isAtEdge ? 0 : MARK_W, isInert, false, 0))
  const line = h_flex().items_start().child(div().flex_1().min_w(0).child(el))
  if (buttons.length === 0) return line

  return line.child(
    div()
      .flex_none()
      .ml(INSET)
      .when(buttons.at(-1)?.emphasis === 'quiet', e => e.mr(-2 * TEXT_PILL_PAD_X))
      .child(buttonsEl(buttons, p, 0, isInert, false, above)),
  )
}

/** `el` with the trunk beside it, `trunk`, outside its fade, so the tree stays whole while the line fades or hides. */
const withTrunk = (el: Element, trunk: Element | null): Element =>
  trunk ? v_flex().relative().child(el).child(trunk) : el

/**
 * The lines a row draws between its title and its panel, drawn by `lineEl`, for `shown`, the form the row draws, each
 * with the trunk `trunkOf` gives beside it, which fades only with the panel. A closing row keeps the lines of the open
 * form it closes from while its panel holds its height, as it keeps that form's panel, so a line its closed form adds,
 * such as a press's "Sending…" that its buttons held under them, does not push the fading panel down. A kept line its
 * closed form drops fades out with the panel (`withPanel`). When a press closed the row (`isPanelPressed`), a line its
 * closed form adds shows faint at once over the top of the panel, in `over`, which takes no space, so the press shows
 * in its first draw. Once the panel is left out, a line the closed form adds fades in from the next draw, from the
 * opacity it shows, once the part of the row's box under its title is nearly at its height (`restFadesAt`), so no line
 * pops in or out and a box that still grows, as that of a row that closes while it opens, never cuts it. Its box stays
 * shut while the panel still shows (`addedLineEl`). A status that comes or
 * goes after that, as `holdLinesAbove` gives it, moves in its own box, as on a row at rest, so it keeps its fade when
 * the close ends, and once it has come it stays there for the rest of the close (`isLineCome`).
 */
export function titleLineEls(
  r: RowBlock,
  shown: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  lineEl: (l: TitleLine, n: number, fade?: (el: Element) => Element) => Element,
  trunkOf: (n: number) => Element | null,
  withPanel: (el: Element) => Element,
): { lines: Element[]; over: Element[] } {
  const drawn = (l: TitleLine, n: number, isFadeStopped = false) => {
    const label = n === 0 && shown === r && r.settled ? m?.label : null
    const fade = label ? (el: Element) => fadedLabel(div().child(el), `settled label ${r.id}`, label, p) : undefined
    const el = lineEl(label ? { ...l, text: label.line } : l, n, fade).id(statusLineId(r.id, n))
    return leavingEl(r, l, el, n, p, trunkOf(n), isFadeStopped)
  }
  const closing = m?.closing ?? null
  const lines = linesOf(shown, p)
  const isFormLeaving = m?.swap?.from != null
  if (closing === null) return { lines: lines.map((l, n) => drawn(l, n, isFormLeaving)), over: [] }
  const kept = linesOf(closing, p)
  const isAdded = (l: TitleLine) => !kept.some(k => k.text === l.text)
  const isDropped = (l: TitleLine) => !lines.some(s => s.text === l.text)
  const fadeName = (n: number) => addedStatusId(r.id, n)
  if (!m?.isPanelLeftOut) {
    const opacity = m?.isPanelPressed ? FAINT_OPACITY : 0
    const added = lines.flatMap((l, n) =>
      isAdded(l) ? [fadeEl(lineEl(l, n).id(fadeName(n)), fadeName(n), opacity, { duration: 0 }, p)] : [],
    )
    const over = m?.isPanelPressed && added.length > 0 ? [overEl(added)] : []
    return { lines: kept.map((l, n) => (isDropped(l) ? withPanel(drawn(l, n, true)) : drawn(l, n))), over }
  }

  const comes = lines.map((l, n) => {
    const isMovedByHold = l.cameAt !== undefined || l.leftAt !== undefined || (l.isStatus === true && m.isLineCome)
    return !isAdded(l) || isMovedByHold ? drawn(l, n) : addedLineEl(r, m, lineEl(l, n), n, p, trunkOf(n))
  })

  return { lines: comes, over: [] }
}

/**
 * A line a closing row's closed form adds once its panel is left out, in a box of its own. While the panel still shows
 * as it fades, as in a close that turns back an open before its panel faded in, the box stays shut and the line hidden,
 * so the panel does not move and the tree beside it, which fades with the panel, stays whole. Then the box opens from
 * none, with the row's box. A box that opens in the close's first draw does the same, and one under a panel that faded
 * before the close left it out takes the line's height at once. The line fades in once its box is nearly open and the
 * part of the row's box under its title is nearly at its height (`restFadesAt`). The trunk beside the line spans the
 * box at the height it is drawn, so the tree stays whole as the box opens.
 */
function addedLineEl(r: RowBlock, m: RowMotion, el: Element, n: number, p: Paint, trunk: Element | null): Element {
  const name = addedStatusId(r.id, n)
  const boxKey = addedAboveId(r.id, n)
  const lineKey = addedAboveLineId(r.id, n)
  const height = p.heights.get(lineKey)
  const isShut = m.isStart || (p.fades.shownOf(panelId(r.id), p.now) ?? 0) > 0
  const boxTo = p.isAtOnce(boxKey) ? undefined : isShut ? 0 : height
  const isOpening =
    isShut || (height !== undefined && (p.heights.get(boxKey) ?? height) < height - HEIGHT_SPRING.epsilon)
  const opensAt = boxOpensAt(p, `fit ${boxKey}`, boxTo, enterDelayMs(height ?? 0))
  const startsAt = isOpening ? Math.max(m.restFadesAt, opensAt) : m.restFadesAt
  const fade = isShut ? { opacity: 0, duration: 0 } : { opacity: 1, duration: ENTER_FADE_MS, startsAt }
  const shown = fadeEl(el.id(statusLineId(r.id, n)), name, fade.opacity, fade, p)

  return withTrunk(sizeEl(boxKey, p, springBox(`fit ${boxKey}`, boxTo).child(sizeEl(lineKey, p, shown))), trunk)
}

/** Lines drawn over what follows them, from where they start, taking no space. */
const overEl = (els: Element[]): Element =>
  div()
    .relative()
    .child(div().absolute().top(0).left(0).w_full().child(v_flex().children(els)))

/**
 * A held line whose hold let go, as `holdLinesAbove` gives it: it fades out from the opacity it shows, under its own
 * fade or as the line a closing row added, while its box holds the line's height, then the box shuts, with the row's
 * box, so the buttons under it glide up and no empty space stays. A line that shows nothing, as one a closing row added
 * in a box that never opened, holds no space. A status at rest reports its height as its box's, so a status that comes
 * in its place moves the box from where it is drawn. Other lines draw as they are.
 */
function leavingEl(
  r: RowBlock,
  l: TitleLine,
  el: Element,
  n: number,
  p: Paint,
  trunk: Element | null,
  isFadeStopped: boolean,
): Element {
  const leftAt = l.leftAt
  if (l.cameAt !== undefined) return comingEl(r, l, l.cameAt, el, n, p, trunk, isFadeStopped)
  if (leftAt === undefined) {
    const whole = withTrunk(el, trunk)
    return l.isStatus ? sizeEl(aboveId(r.id), p, sizeEl(aboveLineId(r.id), p, whole)) : whole
  }
  const name = statusLineId(r.id, n)
  const isStart = p.now === leftAt
  const shownNow = isStart
    ? (p.fades.shownOf(name, p.now) ?? p.fades.shownOf(addedStatusId(r.id, n), p.now) ?? 1)
    : (p.fades.shownOf(name, p.now) ?? 1)
  const isFading = p.now < leftAt + HOLD_MS && (l.isHidden === true || shownNow > 0)
  const faded = l.isHidden ? el : fadeEl(el, name, isStart ? shownNow : 0, { duration: LEAVE_FADE_MS }, p)
  const shown = withTrunk(faded, trunk)
  const box = springBox(`fit ${aboveId(r.id)}`, isFading ? p.heights.get(aboveLineId(r.id)) : 0)

  return sizeEl(aboveId(r.id), p, box.child(sizeEl(aboveLineId(r.id), p, shown)))
}

/**
 * A status that came above a row's buttons, as `holdLinesAbove` gives it: its box opens from none, with the row's box,
 * so the buttons under it glide down, and the line shows faint in its first draw, so a press shows at once, then fades
 * in once the box is nearly open. A status that came in place of one of another kind moves its box from the height it
 * was drawn at, as a status under the buttons comes again. One that came in the space of a line that faded out starts
 * hidden. A line in a form the row leaves, `isFadeStopped`, as when the row closes to a form without it or its form
 * swaps, holds its fade where it shows, so it fades out with that form and never rises as it goes.
 */
function comingEl(
  r: RowBlock,
  l: TitleLine,
  cameAt: number,
  el: Element,
  n: number,
  p: Paint,
  trunk: Element | null,
  isFadeStopped: boolean,
): Element {
  const isStart = p.now === cameAt
  const height = p.heights.get(aboveLineId(r.id))
  const from = l.isAgain ? (p.heights.get(aboveId(r.id)) ?? 0) : 0
  const name = statusLineId(r.id, n)
  const boxId = `fit ${aboveId(r.id)}`
  const boxTo = isStart ? from : height
  const fade = {
    duration: ENTER_FADE_MS,
    startsAt: isStart ? p.now : boxOpensAt(p, boxId, boxTo, enterDelayMs(height ?? 0, { x: from, v: 0 })),
    isStopped: isFadeStopped,
  }
  const shown = withTrunk(fadeEl(el, name, isStart ? (l.isSwapped ? 0 : FAINT_OPACITY) : 1, fade, p), trunk)
  const box = springBox(boxId, boxTo)

  return sizeEl(aboveId(r.id), p, box.child(sizeEl(aboveLineId(r.id), p, shown)))
}

/**
 * A row's body lines, `els` drawn for `lines`, with the lines the open row dropped, as `withDropped` puts them in
 * `lines`, in a box of their own, or null when it dropped none: they fade out while the box holds its height, then the
 * box shuts, with the row's box, so the lines under them glide up. In a panel the row no longer acts on, `isLeft`, the
 * box holds its height and the lines the opacity they show, so they fade out with the panel. The trunk beside lines the
 * tree goes on under does not fade, so it keeps joining the lines above and under them.
 */
function droppedEls(r: RowBlock, lines: BodyLine[], els: Element[][], p: Paint, isLeft: boolean): Element[] | null {
  const d = r.droppedLines
  const keys = lines.map(bodyKey)
  const isThere = d !== undefined && d.lines.every((l, i) => keys[d.at + i] === bodyKey(l))
  if (!d || !isThere) return null
  const end = d.at + d.lines.length
  const name = droppedId(r.id)
  const isHolding = isLeft || p.now < d.leftAt + HOLD_MS
  const fade = { duration: LEAVE_FADE_MS, isStopped: isLeft }
  const faded = fadeEl(
    v_flex().id(name).children(els.slice(d.at, end).flat()),
    name,
    p.now === d.leftAt ? 1 : 0,
    fade,
    p,
  )
  const isOnTrunk = d.lines.some(l => l.tree === 'tee' || l.tree === 'trunk') && !d.lines.some(l => l.tree === 'last')
  const shown = withTrunk(faded, isOnTrunk ? trunkEl(0, null, p.t, r.isSelected) : null)
  const box = springBox(`fit ${name}`, isHolding ? p.heights.get(droppedLinesId(r.id)) : 0)

  return [
    ...els.slice(0, d.at).flat(),
    sizeEl(name, p, box.child(sizeEl(droppedLinesId(r.id), p, shown))),
    ...els.slice(end).flat(),
  ]
}

/**
 * A row's body lines, `els` drawn for `lines`, a group for each line, with the lines the open row added, as
 * `holdLinesAbove` gives them, in a box of their own: it opens from none, with the row's box, so the buttons under it
 * glide down. The lines show faint until they have measured, so a press shows at once, then fade in once the box is
 * nearly open. In a panel the row no longer acts on, `isLeft`, as one it keeps while it closes, changes form or leaves,
 * the box holds the height it was drawn at and the lines hold the opacity they show, so they fade out with the panel
 * while the row's box holds its height.
 */
export function addedLinesEls(r: RowBlock, lines: BodyLine[], els: Element[][], p: Paint, isLeft: boolean): Element[] {
  const dropped = droppedEls(r, lines, els, p, isLeft)
  if (dropped) return dropped
  const added = r.addedLines
  const from = added ? addedAt(lines.map(bodyKey), added) : -1
  if (!added || from < 0) return els.flat()
  const end = from + added.keys.length
  const height = p.heights.get(addedLinesId(r.id))
  const isStart = p.now === added.cameAt || height === undefined
  const name = addedId(r.id)
  const opacity = isStart ? FAINT_OPACITY : 1
  const boxTo = isLeft ? (p.heights.get(name) ?? 0) : isStart ? 0 : height
  const opensAt = isStart ? p.now : boxOpensAt(p, `fit ${name}`, boxTo, enterDelayMs(height ?? 0))
  const fade = { duration: ENTER_FADE_MS, startsAt: opensAt, isStopped: isLeft }
  const shown = fadeEl(v_flex().id(name).children(els.slice(from, end).flat()), name, opacity, fade, p)
  const box = springBox(`fit ${name}`, boxTo)

  return [
    ...els.slice(0, from).flat(),
    sizeEl(name, p, box.child(sizeEl(addedLinesId(r.id), p, shown))),
    ...els.slice(end).flat(),
  ]
}
