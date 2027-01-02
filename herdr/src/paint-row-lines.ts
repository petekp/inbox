import { ENTER_FADE_MS, FAINT_OPACITY, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import type { Color, Element } from 'gpui-kit'
import { div } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { isAnswerLine } from './blocks'
import type { BodyLine, RowBlock, Tone } from './blocks'
import type { DroppedLines } from './body-lines'
import { HOLD_MS } from './block-glide'
import { isStatusUnder } from './held-line'
import { addedAt, bodyKey, droppedBox } from './body-lines'
import {
  addedStatusId,
  statusLineId,
  aboveId,
  aboveLineId,
  addedAboveId,
  addedAboveLineId,
  addedId,
  addedLinesId,
  laterLinesId,
  panelId,
} from './heights'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { sizeEl, springBox } from './paint-space'
import type { RowMotion } from './motion'
import { boxOpensAt, buttonsEl, fadedLabel, fadeEl } from './paint-parts'
import type { RowColumns } from './row-columns'
import { LINE_LEADING_PT } from '../../core/view/layout'
import { settledLabelBoxId, settledLabelHeight, settledLabelId } from './settled-label'
import { isUndoShut, UNDO_GAP, UNDO_LINE_H, undoLineId, undoOf, undoWordsAt } from './undo-left'
import type { Paint } from './paint-theme'
import { resultTintOf } from './paint-title-tint'

/**
 * A line a row draws between its title and its panel. `isStatus` marks the row's status or held line, which sits in a
 * box of its own. `color` draws it in place of its tone while its tint lasts.
 */
type TitleLine = {
  text: string
  tone: Tone
  color: Color | null
  labelMark?: string | undefined
  isHidden?: boolean
  leftAt?: number
  cameAt?: number
  isAgain?: boolean
  isSwapped?: boolean
  isStatus?: true
}

/** The lines a row's form draws between its title and its panel: its settled label when its title's line does not have it, a status after the title, its held line. */
const linesOf = (r: RowBlock, p: Paint): TitleLine[] => [
  ...(r.settled && !isAnswerLine(r)
    ? [{ text: r.settled.label, labelMark: r.settled.labelMark, tone: 'muted' as const, color: null }]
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

/**
 * The line of a row's Undo or Cancel, right under the row's result. The button's outline starts where the result's
 * words do. Once the button leaves a row that stays, the line keeps its height while the button fades out and while the person uses the list, then shuts
 * (`stepUndoLeft`).
 */
export function undoLineEls(shown: RowBlock, m: RowMotion | undefined, p: Paint, x: RowColumns, isInert: boolean) {
  const left = m?.undoLeft ?? null
  const button = undoOf(shown) ?? left?.button
  if (button === undefined) return []
  const id = undoLineId(shown.id)
  const wordsAt = left?.wordsAt ?? undoWordsAt(shown)
  const isShut = left !== null && isUndoShut(left, p.now)
  const line = springBox(`fit ${id}`, isShut ? 0 : UNDO_LINE_H)
    .child(buttonsEl([button], p, x.text + wordsAt, isInert, UNDO_GAP))
    .child(div().h(LINE_LEADING_PT))

  return [sizeEl(id, p, line)]
}

/**
 * The lines a row draws between its title and its panel, drawn by `lineEl`, for `shown`, the form the row draws.
 * A closing row keeps the lines of the open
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
  withPanel: (el: Element) => Element,
): { lines: Element[]; over: Element[] } {
  const drawn = (l: TitleLine, n: number, isFadeStopped = false) => {
    if (n === 0 && shown === r && r.settled && !isAnswerLine(r)) return settledLabelEl(r, l, m, p, lineEl)
    const el = lineEl(l, n).id(statusLineId(r.id, n))
    return leavingEl(r, l, el, n, p, isFadeStopped)
  }
  const closing = m?.closing ?? null
  const lines = linesOf(shown, p)
  const isFormLeaving = m?.swap?.from != null
  if (closing === null || isFormLeaving) return { lines: lines.map((l, n) => drawn(l, n, isFormLeaving)), over: [] }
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
    return !isAdded(l) || isMovedByHold ? drawn(l, n) : addedLineEl(r, m, lineEl(l, n), n, p)
  })

  return { lines: comes, over: [] }
}

/**
 * A settled row's result, `l`, in a box whose height springs, so what is under it glides when its words change to
 * fewer or more lines. While they change, the label of `m` gives the words to draw and their fade. Words that come fade in once
 * the box is nearly open.
 */
function settledLabelEl(
  r: RowBlock,
  l: TitleLine,
  m: RowMotion | undefined,
  p: Paint,
  lineEl: (l: TitleLine, n: number, fade?: (el: Element) => Element) => Element,
): Element {
  const name = settledLabelId(r.id)
  const label = m?.label ?? null
  const height = settledLabelHeight(r.id, m, p)
  const opensAt = () => boxOpensAt(p, `fit ${name}`, height, enterDelayMs(height ?? 0))
  const fade = label
    ? (el: Element) => fadedLabel(el, name, { ...label, startsAt: label.startsAt ?? opensAt() }, p)
    : undefined
  const el = lineEl(label ? { ...l, text: label.line } : l, 0, fade).id(statusLineId(r.id, 0))

  return sizeEl(settledLabelBoxId(r.id), p, springBox(`fit ${name}`, height).child(sizeEl(name, p, el)))
}

/**
 * A line a closing row's closed form adds once its panel is left out, in a box of its own. While the panel still shows
 * as it fades, as in a close that turns back an open before its panel faded in, the box stays shut and the line hidden,
 * so the panel does not move. Then the box opens from
 * none, with the row's box. A box that opens in the close's first draw does the same, and one under a panel that faded
 * before the close left it out takes the line's height at once. The line fades in once its box is nearly open and the
 * part of the row's box under its title is nearly at its height (`restFadesAt`).
 */
function addedLineEl(r: RowBlock, m: RowMotion, el: Element, n: number, p: Paint): Element {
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

  return sizeEl(boxKey, p, springBox(`fit ${boxKey}`, boxTo).child(sizeEl(lineKey, p, shown)))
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
function leavingEl(r: RowBlock, l: TitleLine, el: Element, n: number, p: Paint, isFadeStopped: boolean): Element {
  const leftAt = l.leftAt
  if (l.cameAt !== undefined) return comingEl(r, l, l.cameAt, el, n, p, isFadeStopped)
  if (leftAt === undefined) return l.isStatus ? sizeEl(aboveId(r.id), p, sizeEl(aboveLineId(r.id), p, el)) : el
  const name = statusLineId(r.id, n)
  const isStart = p.now === leftAt
  const shownNow = isStart
    ? (p.fades.shownOf(name, p.now) ?? p.fades.shownOf(addedStatusId(r.id, n), p.now) ?? 1)
    : (p.fades.shownOf(name, p.now) ?? 1)
  const isFading = p.now < leftAt + HOLD_MS && (l.isHidden === true || shownNow > 0)
  const shown = l.isHidden ? el : fadeEl(el, name, isStart ? shownNow : 0, { duration: LEAVE_FADE_MS }, p)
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
  const shown = fadeEl(el, name, isStart ? (l.isSwapped ? 0 : FAINT_OPACITY) : 1, fade, p)
  const box = springBox(boxId, boxTo)

  return sizeEl(aboveId(r.id), p, box.child(sizeEl(aboveLineId(r.id), p, shown)))
}

/**
 * A row's body lines, `els` drawn for `lines`, with the lines the open row dropped, as `withDropped` puts them in
 * `lines`, in a box of their own, or null when it dropped none: they fade out while the box holds its height, then the
 * box shuts, with the row's box, so the lines under them glide up. In a panel the row no longer acts on, `isLeft`, the
 * box holds the height it was drawn at and the lines the opacity they show, so they fade out with the panel. Lines
 * dropped while their box still opened leave from the height and the opacity it had reached.
 */
function droppedEls(r: RowBlock, lines: BodyLine[], els: Element[][], p: Paint, isLeft: boolean): Element[] | null {
  const d = r.droppedLines
  const keys = lines.map(bodyKey)
  const isThere = d !== undefined && d.lines.every((l, i) => keys[d.at + i] === bodyKey(l))
  if (!d || !isThere) return null
  const end = d.at + d.lines.length
  const { box: name, lines: linesName } = droppedBox(d, r.id)
  const isStart = p.now === d.leftAt
  const isHolding = p.now < d.leftAt + HOLD_MS
  const whole = p.heights.get(linesName)
  const held = isLeft || d.wasOpening ? (p.heights.get(name) ?? whole) : whole
  const fade = { duration: LEAVE_FADE_MS, isStopped: isLeft }
  const shown = fadeEl(
    v_flex().id(name).children(els.slice(d.at, end).flat()),
    name,
    isStart && !d.wasOpening ? 1 : 0,
    fade,
    p,
  )
  const box = springBox(`fit ${name}`, isHolding || isLeft ? held : 0)

  return [
    ...els.slice(0, d.at).flat(),
    sizeEl(name, p, box.child(sizeEl(linesName, p, shown))),
    ...els.slice(end).flat(),
  ]
}

/** Where the lines open row `r` added start in `lines`, or -1 when none of them draw there. */
const addedFrom = (r: RowBlock, lines: BodyLine[]): number =>
  r.addedLines ? addedAt(lines.map(bodyKey), r.addedLines) : -1

/** Where the lines open row `r` added start in `lines`, when they are the last of them, or -1. */
export function addedEndFrom(r: RowBlock, lines: BodyLine[]): number {
  const from = addedFrom(r, lines)

  return from >= 0 && from + (r.addedLines?.keys.length ?? 0) === lines.length ? from : -1
}

/** As `addedEndFrom`, for the lines the row dropped, `d`. */
export const droppedEndFrom = (d: DroppedLines, lines: BodyLine[]): number =>
  d.at + d.lines.length === lines.length ? d.at : -1

/**
 * A row's body lines, `els` drawn for `lines`, a group for each line, with the lines the open row added, as
 * `holdLinesAbove` gives them, in a box of their own: it opens from none, with the row's box, so the buttons under it
 * glide down. The lines show faint until they have measured, so a press shows at once, then fade in once the box is
 * nearly open. In a panel the row no longer acts on, `isLeft`, as one it keeps while it closes, changes form or leaves,
 * the box holds the height it was drawn at and the lines hold the opacity they show, so they fade out with the panel
 * while the row's box holds its height. `endTrim` is the space the row adds or leaves out under a box that ends it. The
 * box leaves it out of its own height, which a status that comes under it would otherwise change. Lines that join them
 * while the box opens (`later`) fade in on their own, once the box is nearly at its new height.
 */
export function addedLinesEls(
  r: RowBlock,
  lines: BodyLine[],
  els: Element[][],
  p: Paint,
  isLeft: boolean,
  endTrim: number,
): Element[] {
  const dropped = droppedEls(r, lines, els, p, isLeft)
  if (dropped) return dropped
  const added = r.addedLines
  const from = addedFrom(r, lines)
  if (!added || from < 0) return els.flat()
  const end = from + added.keys.length
  const height = p.heights.get(addedLinesId(r.id))
  const isStart = p.now === added.cameAt || height === undefined
  const name = addedId(r.id)
  const opacity = isStart ? FAINT_OPACITY : 1
  const boxTo = isLeft ? (p.heights.get(name) ?? 0) : isStart ? 0 : height
  const opensAt = isStart ? p.now : boxOpensAt(p, `fit ${name}`, boxTo, enterDelayMs(height ?? 0))
  const fade = { duration: ENTER_FADE_MS, startsAt: opensAt, isStopped: isLeft }
  const firstEnd = from + (added.later?.from ?? added.keys.length)
  const laterName = laterLinesId(r.id)
  const isLaterStart = p.now === added.later?.cameAt || p.heights.get(laterName) === undefined
  const laterLines = v_flex().id(laterName).children(els.slice(firstEnd, end).flat())
  const later = fadeEl(laterLines, laterName, isLaterStart ? FAINT_OPACITY : 1, fade, p)
  const inner = [...els.slice(from, firstEnd).flat(), ...(added.later ? [sizeEl(laterName, p, later)] : [])]
  const shown = fadeEl(v_flex().id(name).children(inner), name, opacity, fade, p)
  const box = springBox(`fit ${name}`, boxTo)

  return [
    ...els.slice(0, from).flat(),
    sizeEl(name, p, box.child(sizeEl(addedLinesId(r.id), p, shown))).when(end === lines.length, e => e.mb(endTrim)),
    ...els.slice(end).flat(),
  ]
}
