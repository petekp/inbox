import type { UnderMotion } from './under-line'
import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { TASK_MARK } from '../../core/view/help'
import { BUTTON_LABEL } from '../../core/view/tones'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { actionLabel } from '../../core/view/rows'
import type { Button, Mark } from './blocks'
import { foldOf } from './fold-all'
import {
  BUTTON_H,
  BUTTON_PAD_X,
  BUTTON_PAD_Y,
  CONTROL_GAP,
  INSIDE_GAP,
  LINE_HEIGHT,
  MARK_W,
  FILL_RADIUS,
  SMALL_GAP,
  TEXT_PILL_PAD_X,
  colorOf,
  filledHoverOf,
  filledPressedOf,
  hoverFillOf,
  pressedFillOf,
  quietLabelOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { terminalArrowEl } from './paint-chevron'
import { checkboxEl } from './paint-checkbox'
import { besidePillCount, buttonWidthKey } from './button-widths'
import { buttonGuardEl, edgeGuardEls } from './paint-guard'
import { TIMED_H, TIMED_W, quietTimeLeftEl, quietTimedKey, timeLeftEl } from './paint-timer'
import type { Handed, HeldFades } from './held-fades'
import type { BoxAims } from './box-aims'
import { HEIGHT_SPRING } from '../../core/view/springs'

/**
 * A button takes the look of its emphasis: `primary` filled, `normal` outlined, `quiet` a bare label. A pill centers its
 * label. A quiet button's padding is cancelled by an equal negative margin, and its label starts at that padding, so a
 * quiet button that starts a line puts its label where the text above it starts. A timed pill has a fixed width. A
 * quiet timed button is as wide as its label and padding, which its fill spans. A button whose press is out keeps its size, loses
 * its fill and border, and is the quietest thing in its row. A timed button's time left stays drawn and pauses while
 * its press is out. A timed button carries a fade from its first draw, so once it is spent it fades out from where it
 * shows, in the shape it had, and leaves its place empty. One in a form that is leaving holds the opacity it shows, so it
 * goes with that form and never sooner. A row can be drawn after its page was worked out, as when a hidden pane comes back, so
 * a timed button whose time ended since draws spent. A button of a block that is leaving draws but
 * takes no clicks, so the block keeps its height as it fades. A button that takes no clicks shows no hover or pressed
 * change. A button that `canWrap` narrows to its line and wraps its label onto more lines, growing a line's height for
 * each. A timed button keeps one line, since its time left fills it. A button on a tinted fill, such as a banner's, names
 * that fill as `under`: its label while its press is out draws muted and does not fade, since a faded muted label is
 * hard to read there. A recommended answer on a line `room` wide draws its label as `shownLabel` says.
 */
export function buttonEl(
  planned: Button,
  p: Paint,
  isInert = false,
  canWrap = false,
  under?: Theme[keyof Theme],
  room?: number,
): Element {
  const { t } = p
  const drawnAt = p.drawnAt()
  const isTimeOver = planned.runsOutAt !== undefined && !planned.isOut && planned.runsOutAt <= drawnAt
  const b: Button = isTimeOver ? { ...planned, isSpent: true } : planned
  const label = shownLabel(b, p, room)
  const isPill = b.emphasis !== 'quiet'
  const runsOutAt = b.runsOutAt
  const left = b.isSpent ? undefined : p.timeLeft.get(b.id)
  const isWrapping = canWrap && runsOutAt === undefined
  const labelColor = b.isOut
    ? t.muted
    : b.emphasis === 'primary'
      ? t.solid_foreground
      : isPill
        ? t.foreground
        : quietLabelOf(t, under)
  const box = h_flex().id(`button ${b.id}`)
  const sized = isWrapping
    ? box.flex_shrink_1().min_w(0).min_h(BUTTON_H).py(BUTTON_PAD_Y)
    : b.labelEnd === undefined
      ? box.flex_none().h(runsOutAt === undefined ? BUTTON_H : TIMED_H)
      : box.flex_shrink_1().min_w(0).h(BUTTON_H)
  const base = sized
    .items_center()
    .font_weight(BUTTON_LABEL.weight)
    .when(isPill, e => e.justify_center())
    .when(!b.isSpent, e => e.accessibility_label(b.label))
    .when(runsOutAt !== undefined, e => {
      if (isPill) return e.relative().w(TIMED_W)
      return b.isSpent ? e.relative() : e.relative().on_size_change(p.sizeReport(quietTimedKey(b.id), true))
    })
    .when(left !== undefined, e => {
      if (!left) return e
      const at = runsOutAt ?? 0

      return e.child(
        isPill
          ? timeLeftEl(b.id, left, at, p.now, t)
          : quietTimeLeftEl(b.id, left, at, p.now, t, p.heights.widthOf(quietTimedKey(b.id))),
      )
    })
    .child(isWrapping ? div().min_w(0).whitespace_normal().child(label) : labelEl({ ...b, label }))
    .when(b.isOpening === true, e => e.gap(SMALL_GAP).child(terminalArrowEl(labelColor)))
  const shaped = !isPill
    ? base.px(TEXT_PILL_PAD_X).ml(-TEXT_PILL_PAD_X).mr(TEXT_PILL_PAD_X).rounded(FILL_RADIUS)
    : runsOutAt === undefined
      ? base
          .px(BUTTON_PAD_X)
          .rounded(BUTTON_H / 2)
          .border_1()
      : base.rounded(TIMED_H / 2).border_1()
  // A row draws again on its own when a button's time runs out, up to `TIME_LEFT_STEP_MS` after the page's `now`.
  const fadesFrom = { fades: p.fades, now: isTimeOver ? Math.max(p.now, drawnAt) : p.now }
  const timedEl = (el: Element, opacity: number, duration: number) =>
    runsOutAt === undefined
      ? el.opacity(opacity)
      : fadeEl(el, `timed ${b.id}`, opacity, { duration, isStopped: isInert }, fadesFrom)
  if (b.isOut && under) return shaped.border_color(t.input).text_color(labelColor).disabled(true)
  if (b.isOut) return timedEl(shaped.border_color(t.input).text_color(labelColor), OUT_OPACITY, 0).disabled(true)
  const inTone =
    b.emphasis === 'primary'
      ? shaped.border_color(t.solid).bg(t.solid).text_color(labelColor)
      : isPill
        ? shaped.border_color(t.input).text_color(labelColor)
        : shaped.text_color(labelColor)
  if (b.isSpent) return timedEl(inTone, 0, LEAVE_FADE_MS)
  const shownEl = (el: Element) => (runsOutAt === undefined ? el : timedEl(el, 1, 0))
  if (isInert) return shownEl(inTone)
  const live =
    b.emphasis === 'primary'
      ? inTone
          .hover(s => s.bg(filledHoverOf(t)).border_color(filledHoverOf(t)))
          .active(s => s.bg(filledPressedOf(t)).border_color(filledPressedOf(t)))
      : b.emphasis === 'normal'
        ? inTone.hover(s => s.bg(hoverFillOf(t))).active(s => s.bg(pressedFillOf(t)))
        : inTone.hover(s => s.text_color(t.foreground)).active(s => s.text_color(t.foreground).bg(pressedFillOf(t)))

  return shownEl(live).on_click((e, cx) => {
    cx.stop_propagation()
    if (p.takesClick(e, foldOf(b.does))) p.press(b, cx, e.modifiers.alt)
  })
}

/**
 * The buttons at the end of a text line. A last quiet button's label ends where the line's text does, and its fill
 * reaches `fillPad` past the label, to where the rows' fills end. Its margin takes back the padding before the label
 * too, except beside a pill, which the fill would touch.
 */
export const lineEndButtonEls = (buttons: Button[], p: Paint, isInert: boolean, fillPad: number): Element[] =>
  buttons.map((b, i) => {
    const el = buttonEl(b, p, isInert)
    const isLastQuiet = b.emphasis === 'quiet' && i === buttons.length - 1
    const before = buttons[i - 1]
    const isBesidePill = before !== undefined && before.emphasis !== 'quiet'

    return isLastQuiet
      ? el
          .px(fillPad)
          .ml(isBesidePill ? 0 : -fillPad)
          .mr(-fillPad)
      : el
  })

/**
 * The key a recommended answer's whole label, drawn hidden on one line, reports its width under. It names the label,
 * so an answer whose label or recommendation changes reads no width measured for another label.
 */
export const markedKey = (b: Pick<Button, 'id' | 'label'>) => `marked ${b.id} ${b.label}`

/**
 * Each recommended answer's whole label on one line, in its button's padding and border, drawn at no opacity and no
 * height over a `relative` box, as the look's other measuring copies are. Its width says whether the label fits its
 * line, as `shownLabel` reads it.
 */
export const markedLabelEls = (buttons: Button[], p: Paint): Element[] =>
  buttons.flatMap(b =>
    b.unmarkedLabel === undefined
      ? []
      : [
          h_flex()
            .id(markedKey(b))
            .absolute()
            .top(0)
            .left(0)
            .opacity(0)
            .h(0)
            .whitespace_nowrap()
            .font_weight(BUTTON_LABEL.weight)
            .px(BUTTON_PAD_X)
            .border_1()
            .child(b.label)
            .on_size_change(p.sizeReport(markedKey(b), true)),
        ],
  )

/**
 * The label a button draws on a line `room` wide. A recommended answer draws its whole label where that fits on one
 * line, else its label without "(recommended)", as `actionLabel` decides. It draws without until the whole label has
 * measured, so a narrow line never wraps it first.
 */
function shownLabel(b: Button, p: Paint, room: number | undefined): string {
  if (b.unmarkedLabel === undefined || room === undefined) return b.label
  const width = p.heights.widthOf(markedKey(b))

  return actionLabel(
    { label: b.unmarkedLabel, isPrimary: true, isOut: b.isOut },
    () => width !== undefined && width <= room,
  )
}

/**
 * The label, over hidden copies of the button's other labels, which hold the width of the widest. One with a `labelEnd`
 * is cut before it on a line too narrow for both. The end starts where the cut label's letters end, not where its room
 * does, and a hidden copy of the end holds its room.
 */
function labelEl(b: Button): Element | string {
  if (b.labels)
    return v_flex()
      .items_center()
      .child(b.label)
      .children(b.labels.filter(l => l !== b.label).map(l => div().invisible().h(0).child(l)))
  if (b.labelEnd === undefined) return b.label

  const end = div().absolute().top(0).left_full().whitespace_nowrap().child(b.labelEnd)
  const cut = div().relative().max_w_full().child(div().truncate().child(b.label)).child(end)

  return h_flex()
    .min_w(0)
    .child(v_flex().min_w(0).items_center().child(cut))
    .child(div().flex_none().invisible().child(b.labelEnd))
}

/** How far a button whose press is out fades back, so it is the quietest thing in its row. */
const OUT_OPACITY = 0.5

/**
 * The buttons wrap by line, and a button wider than its line wraps its label. The quiet buttons that come last stay on
 * the last pill's line as far as they fit (`besidePillCount`). The rest share one group, and in it the follow-ups share
 * another, which wraps to the next line whole. `isInert` may name the buttons that take no press, and `shown` wraps a
 * button as its line draws it. `width` is the width of the box the line fills, which says whether a recommended
 * answer's whole label fits on one line. `endGap` is the space under the buttons when they end a row: under a pill all
 * of it, and under a last line of quiet buttons less, since their boxes hold space under their labels. It changes no
 * button's place. A button that takes presses keeps them from an open row around it, and so does the space between two
 * lines (`paint-guard.ts`).
 */
export const buttonsEl = (
  buttons: Button[],
  p: Paint,
  indent: number,
  isInert: boolean | ((b: Button) => boolean) = false,
  above: number = CONTROL_GAP,
  shown: (b: Button, el: Element) => Element = (_, el) => el,
  width?: number,
  endGap?: number,
): Element => {
  const inertOf = (b: Button) => (typeof isInert === 'boolean' ? isInert : isInert(b))
  const followUps = buttons.filter(b => b.isFollowUp)
  const others = buttons.filter(b => !b.isFollowUp)
  const lastPill = others.findLastIndex(b => b.emphasis !== 'quiet')
  const upToLastPill = others.slice(0, lastPill + 1)
  const recommended = others.filter(b => b.unmarkedLabel !== undefined)
  const room = width === undefined ? undefined : Math.max(0, width - indent)

  const quietCount = others.length - upToLastPill.length
  const isGroupOneButton = quietCount + followUps.length === 1
  const canSplitGroup = lastPill >= 0 && quietCount > 0 && !isGroupOneButton
  const isAnyTimed = others.some(b => b.runsOutAt !== undefined)
  const areWidthsRead = canSplitGroup && !isAnyTimed && room !== undefined
  const fitCount = areWidthsRead ? besidePillCount(others, lastPill, p, room) : null
  const besidePill = canSplitGroup ? (fitCount ?? quietCount) : 0
  const firstLines = others.slice(0, upToLastPill.length + besidePill)
  const quietAtEnd = others.slice(firstLines.length)

  const otherEl = (b: Button) => {
    const el = buttonEl(b, p, inertOf(b), true, undefined, room).when(areWidthsRead, e =>
      e.on_size_change(p.sizeReport(buttonWidthKey(b), true)),
    )

    return buttonGuardEl(el, b, p, inertOf(b), b.runsOutAt === undefined)
  }
  const firstLinesEl = (b: Button) => shown(b, otherEl(b).pb(CONTROL_GAP).mb(0))
  const followUpEl = (b: Button) => shown(b, buttonGuardEl(buttonEl(b, p, inertOf(b)), b, p, inertOf(b), false, 0))
  const followUpsEl = h_flex()
    .relative()
    .flex_wrap()
    .items_center()
    .gap_x(CONTROL_GAP)
    .gap_y(INSIDE_GAP)
    .children(followUps.map(followUpEl))
    .children(edgeGuardEls(followUps, p, followUps.every(inertOf)))

  return h_flex()
    .flex_wrap()
    .items_start()
    .gap_x(CONTROL_GAP)
    .pt(above)
    .pl(indent)
    .mb((endGap ?? 0) - CONTROL_GAP)
    .when(recommended.length > 0, e => e.relative().children(markedLabelEls(recommended, p)))
    .children(firstLines.map(firstLinesEl))
    .when(quietAtEnd.length + followUps.length > 0, e =>
      e.child(
        h_flex()
          .flex_wrap()
          .items_start()
          .min_w(0)
          .gap(CONTROL_GAP)
          .pb(endGap === undefined ? CONTROL_GAP : 0)
          .children(quietAtEnd.map(b => shown(b, otherEl(b))))
          .when(followUps.length > 0, x => x.child(followUpsEl)),
      ),
    )
}

const isCheckbox = (m: Mark | null) => m?.text === TASK_MARK.mark

/** A mark by itself, as wide as it draws. */
function markGlyphEl(m: Mark | null, t: Theme, tint: Theme[keyof Theme] | null = null) {
  const color = tint ?? (m === null || m.tone === null ? t.muted : colorOf(t, m.tone))
  if (isCheckbox(m)) return checkboxEl(color)

  return div()
    .flex_none()
    .text_color(color)
    .when(m?.isRunning === true, e => e.loop('opacity', { from: 1, to: 0.3, period: RUNNING_PULSE_MS }))
    .child(m?.text ?? '')
}

/** A mark, at the start of the column that hangs before the text, so a tab's first marks sit on the panel's edge. */
export const markEl = (m: Mark | null, t: Theme, tint: Theme[keyof Theme] | null = null): Element =>
  isCheckbox(m)
    ? h_flex()
        .w(MARK_W)
        .h(LINE_HEIGHT)
        .flex_none()
        .items_center()
        .child(markGlyphEl(m, t, tint))
    : markGlyphEl(m, t, tint).w(MARK_W)

export const lineEl = (text: string, color: Theme[keyof Theme], indent: number = MARK_W) =>
  div().pl(indent).pt(INSIDE_GAP).whitespace_normal().text_color(color).child(text)

/**
 * `el`, with id `id`, set `depth` nesting steps and `inset` more in from where it starts, with its right edge kept
 * `p.edge` inside the panel's. Its left edge springs, so a change of nesting or inset slides the line, and the connectors that
 * keep their names slide with it. Its words wrap where `p.insets` says while it slides.
 */
export function nestedEl(
  el: Element,
  id: string,
  depth: number,
  p: Pick<Paint, 'insets' | 'now' | 'step' | 'edge'>,
  inset = 0,
): Element {
  const at = depth * p.step + inset

  return el
    .id(id)
    .relative()
    .left(at)
    .spring('left', HEIGHT_SPRING)
    .pr(p.edge + p.insets.wrapOf(id, at, p.now))
}

/**
 * `el` in a box named `id`, `x` in from where it starts. The box's left edge springs as `x` changes, so `el` slides, and
 * its right edge stays where it was, with `el` wrapping where `p.insets` says while it slides.
 */
export const slidEl = (el: Element, id: string, x: number, p: Pick<Paint, 'insets' | 'now'>): Element =>
  div()
    .id(id)
    .relative()
    .left(x)
    .spring('left', HEIGHT_SPRING)
    .pr(p.insets.wrapOf(id, x, p.now))
    .child(el)

/** The transition that draws a fade `HeldFades` handed: eased in when the fade eases in, else eased out. */
const handedFade = (handed: Handed) =>
  ({ duration: handed.ms, easing: handed.isEasedIn ? 'ease-in' : 'ease-out' }) as const

/** `el` at the opacity `HeldFades` handed it, fading there when the handed fade takes time. */
function handedEl(el: Element, handed: Handed): Element {
  if (handed.ms > 0) return el.opacity(handed.opacity).transition('opacity', handedFade(handed))

  return handed.opacity === 1 ? el : el.opacity(handed.opacity)
}

/** `el`, named `id`, drawn at `opacity`, fading there only from a fade it followed (`HeldFades.still`). */
export const stillEl = (el: Element, id: string, opacity: number, p: { fades: HeldFades; now: number }): Element =>
  handedEl(el, p.fades.still(id, opacity, p.now))

/**
 * `el`, named `id`, whose line goes once a hold ends, so it fades out if it was fading (`HeldFades.goes`). One at rest
 * keeps its opacity, or when it `isFollowing`, follows `otherwise` down but never back up. One the last draw did not
 * draw takes `otherwise`.
 */
export function goingEl(
  el: Element,
  id: string,
  p: { fades: HeldFades; now: number },
  otherwise: (el: Element) => Element,
  isFollowing: boolean,
): Element {
  const taken: { el: Element | null; handed: Handed | null } = { el: null, handed: null }
  const takes = (): Handed => {
    taken.el = otherwise(el)
    taken.handed = p.fades.elementHandedOf(id) ?? { opacity: 1, ms: 0 }

    return taken.handed
  }
  const handed = p.fades.goes(id, p.now, isFollowing ? takes : undefined)
  if (handed === null) return otherwise(el)

  return taken.el !== null && taken.handed === handed ? taken.el : handedEl(el, handed)
}

/**
 * When content that waits for the box named `box`, which springs to `to` in this draw, starts to fade in: `waitMs`
 * after the box took that aim, `waitMs` being how long the box takes from there to be nearly open.
 */
export const boxOpensAt = (p: { boxes: BoxAims; now: number }, box: string, to: number | undefined, waitMs: number) =>
  p.boxes.aimedAt(box, to, p.now) + waitMs

/**
 * `el` fading to `opacity`, eased in if the glide `isEasedIn`, else eased out, as the paint's `HeldFades` holds the fade named `name`, and for an element named
 * `id`, from where that fade shows in the draw it first draws (`HeldFades.join`). The fade starts at the glide's
 * `startsAt`, or at once without one. A glide `isStopped` holds the fade where it shows (`HeldFades.fade`).
 */
export function fadeEl(
  el: Element,
  name: string,
  opacity: number,
  glide: { duration: number; startsAt?: number; isStopped?: boolean; isEasedIn?: boolean },
  p: { fades: HeldFades; now: number },
  id?: string,
): Element {
  const startsAt = glide.startsAt ?? p.now
  const fade = p.fades.fade(name, opacity, glide.duration, startsAt, p.now, glide.isStopped, glide.isEasedIn)
  const handed = id === undefined ? fade : p.fades.join(id, name, p.now)

  return el.opacity(handed.opacity).transition('opacity', handedFade(handed))
}

export function fadedLabel(el: Element, name: string, motion: UnderMotion<string>, p: Paint): Element {
  return fadeEl(
    el.id(name),
    name,
    motion.opacity ?? 1,
    { duration: motion.fadeMs, startsAt: motion.startsAt ?? p.now },
    p,
  )
}
