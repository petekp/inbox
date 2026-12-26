import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { STALL_GAP } from '../../core/view/status-page-parts'
import { nameWords } from '../../core/domain/status-limits'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Block, StatusLine } from './blocks'
import {
  CONTROL_GAP,
  END_SPACE,
  LINK_PAD,
  FILL_RADIUS,
  SMALL_GAP,
  colorOf,
  faintOf,
  supportingOf,
  nestedButtonsX,
  pressedFillOf,
} from './paint-theme'
import { scopedId } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { buttonsEl, fadeEl, lineEl, lineEndButtonEls, markEl, nestedEl, slidEl } from './paint-parts'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { swapPartFade } from './block-swap'
import { countFade, leaveFade } from './count-left'
import type { CountLeft } from './count-left'
import type { StatusPart } from './block-swap'
import { fillOf, fillPadOf } from './paint-frame'
import { ruleLine } from './paint-notes'
import { foldChevronEl, pageArrowEl } from './paint-chevron'
import { contentBoxId } from './box-heights'
import { helpLineEl } from './paint-help-line'
import { sessionLinkEl } from './paint-session-link'
import { NO_BREAK_SPACE } from './styled-words'

/**
 * One part of a line built from parts, such as a PR's status line or a Status line's name and stall. gpui-kit has no
 * inline span, so each part is an item of a wrapping row. A part that does not fit moves whole to the next line, which
 * starts at the left edge. A part wider than the line wraps inside it.
 */
export const statusPartEl = (text: string): Element => div().min_w(0).max_w_full().whitespace_normal().child(text)

/**
 * A name's last word and what follows it, as a chevron, as one item of the name's wrapping row, so they share the word's
 * line. The item wraps too: a word that fills its line by itself keeps whole, and what follows drops below it.
 */
export const lastWordEl = (word: Element, after: Element[]): Element =>
  h_flex().flex_wrap().items_start().min_w(0).max_w_full().child(word).children(after)

/** `el`, with its fill reaching `pad` past its text on each side, and its text where it would be with no fill. */
const fillReachEl = <E extends Element>(el: E, pad: number): E => el.px(pad).mx(-pad)

const nameColorOf = (level: StatusLine['nameLevel'], t: Theme) =>
  level === 'faint' ? faintOf(t) : level === 'supporting' ? supportingOf(t) : t.muted

/** A part of a Status line that does not change. */
const SHOWN_PART = { opacity: 1, duration: LEAVE_FADE_MS }

/**
 * The parts of the block `id`, each faded as its change of form, `BlockSwap`, gives it. A mark that turns into another
 * takes its new form when the new parts come, with no fade, so the mark's column never shows empty. A part that does not
 * change still declares its fade, since gpui-kit animates only a later change of opacity, and a part that starts to change
 * while the others fade out must fade from where it is. `areButtonsLeaving` says the buttons fade out, so they take no
 * press.
 */
export function partsOf(prefix: string, id: string, mark: StatusLine['mark'], p: Paint) {
  const m = p.motion.get(id)
  const swap = m?.blockSwap ?? null
  const inAt = swap?.inWaitMs == null ? null : (p.boxes.at(contentBoxId(id, m)) ?? p.now) + swap.inWaitMs
  const from = swap?.from
  const isMarkKept =
    from !== undefined && (from.kind === 'status' || from.kind === 'heading') && from.mark !== null && mark !== null
  const partEl = (part: StatusPart, el: Element): Element => {
    const name = `${prefix} ${part} ${id}`
    const fade = swap?.parts?.includes(part) && !(part === 'mark' && isMarkKept) ? swapPartFade(swap, inAt) : SHOWN_PART
    return fadeEl(el.id(scopedId(name, p)), name, fade.opacity, fade, p)
  }

  return { partEl, areButtonsLeaving: swap?.isOut === true && swap.parts?.includes('buttons') === true }
}

/** A label's text with its count, a tab's count gap after it. A cut text is cut before the count. */
const labelTextEl = (text: string, count: number | null, isCut: boolean): Element =>
  h_flex()
    .min_w(0)
    .max_w_full()
    .items_start()
    .child(
      div()
        .min_w(0)
        .when(isCut, e => e.truncate())
        .when(!isCut, e => e.whitespace_normal())
        .child(text),
    )
    .children(count === null ? [] : [div().flex_none().pl(SMALL_GAP).child(`${count}`)])

/**
 * A label heading, as the goal's: its mark and label, ruled to its buttons. The buttons go to the next line when they do
 * not fit, unless `isNameCut` cuts the label in a narrow pane. While its parts change, the parts that change fade out,
 * and then the new ones fade in (`partsOf`).
 */
export function labelEl(b: Extract<Block, { kind: 'heading' }>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl, areButtonsLeaving } = partsOf('label', b.id, b.mark, p)
  const buttons = h_flex()
    .flex_none()
    .flex_wrap()
    .max_w_full()
    .gap(CONTROL_GAP)
    .items_center()
    .children(lineEndButtonEls(b.buttons, p, isInert || areButtonsLeaving, fillPadOf(b, p)))

  if (b.opens !== undefined) return sessionLabelEl(b, b.opens, buttons, p, isInert)
  const isNameCut = p.isNarrow && b.isNameCut === true
  const name = labelTextEl(b.text, b.count, isNameCut)

  return h_flex()
    .when(!isNameCut, e => e.flex_wrap())
    .pl(p.edge)
    .pr(p.edge)
    .gap(CONTROL_GAP)
    .items_center()
    .child(
      h_flex()
        .min_w(0)
        .items_center()
        .when(b.mark !== null, e => e.child(partEl('mark', markEl(b.mark, t))))
        .child(partEl('name', name.text_color(b.mark?.tone ? colorOf(t, b.mark.tone) : t.muted))),
    )
    .child(ruleLine(t).min_w(isNameCut ? 0 : END_SPACE))
    .child(partEl('buttons', buttons))
}

/** A session's label: its name and count, ruled to the chevron of the page the line opens. A long name is cut before its count. */
function sessionLabelEl(
  b: Extract<Block, { kind: 'heading' }>,
  opens: SessionKey,
  buttons: Element,
  p: Paint,
  isInert: boolean,
): Element {
  const { t } = p
  const fill = fillOf(b, p)
  const line = h_flex()
    .id(`open ${b.id}`)
    .flex_1()
    .min_w(0)
    .px(p.edge - fill.left)
    .py(LINK_PAD)
    .gap(CONTROL_GAP)
    .items_center()
    .text_color(t.muted)
    .accessibility_label(`Open ${b.text}`)
    .child(labelTextEl(b.text, b.count, true))
    .child(ruleLine(t).min_w(0))
    .child(pageArrowEl(t.muted))

  return h_flex()
    .mx(fill.left)
    .items_center()
    .child(sessionLinkEl(line, { key: opens, line: b.id }, p, isInert).rounded(fill.radius))
    .when(b.buttons.length > 0, e => e.child(buttons.ml(CONTROL_GAP)))
}

/** A fold the line drew that went, without clicks, fading out with its chevron and count. */
function foldLeftEls(id: string, left: CountLeft | null, p: Paint): Element[] {
  if (left?.fold == null) return []
  const fade = leaveFade(left, p.now)
  const fadeOf = (name: string) => (el: Element) => fadeEl(el.id(name), name, fade.opacity, fade, p)
  const countId = `fold count ${id}`
  const count = left.count === null ? {} : { count: { id: countId, value: left.count, fade: fadeOf(countId) } }

  return [
    foldChevronEl(p.t, {
      isOpen: left.fold.isOpen,
      isLive: false,
      level: left.fold.level,
      chevronFade: fadeOf(`fold chevron ${id}`),
      ...count,
    }),
  ]
}

/**
 * A Status line. While its parts change, the parts that change fade out, and then the new ones fade in (`partsOf`).
 * The count of rows its fold hides fades out as the line unfolds (`countFade`), and a fold that goes fades out whole
 * (`foldLeftEls`). Its indent springs, as `nestedEl`
 * sets it.
 */
export function statusEl(s: StatusLine, p: Paint, isInert: boolean): Element {
  const { t } = p
  if (s.does !== undefined) return helpLineEl(s, s.does, p)
  const { partEl, areButtonsLeaving } = partsOf('status', s.id, s.mark, p)
  const words = nameWords(s.name).map(word => word.replaceAll(' ', NO_BREAK_SPACE))
  const nameWordEl = (text: string) =>
    statusPartEl(text)
      .when(s.isBold, e => e.font_semibold())
      .when(s.nameLevel !== 'plain', e => e.text_color(nameColorOf(s.nameLevel, t)))
      .when(s.nameTone !== undefined, e => e.text_color(colorOf(t, s.nameTone ?? 'needsYou')))
  const stall = s.stall ? [statusPartEl(s.stall.text).text_color(colorOf(t, s.stall.tone))] : []
  const toggle = s.fold?.toggle
  const left = p.motion.get(s.id)?.countLeft ?? null
  const count = countFade(s.fold?.isFolded === true ? s.fold.count : null, left, p.now)
  const countId = `fold count ${s.id}`
  const chevron = s.fold
    ? [
        foldChevronEl(t, {
          isOpen: !s.fold.isFolded,
          isLive: toggle !== undefined && !isInert,
          level: s.fold.level,
          ...(count
            ? { count: { id: countId, value: count.count, fade: el => fadeEl(el, countId, count.opacity, count, p) } }
            : {}),
        }),
      ]
    : foldLeftEls(s.id, left, p)

  const nameEl = h_flex()
    .id(`fold ${s.id}`)
    .items_start()
    .rounded(FILL_RADIUS)
    .when(toggle !== undefined && !isInert, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        // The second click of a double-click would fold again what the first one opened.
        .on_click((e, cx) => (toggle && e.click_count <= 1 ? p.press(toggle, cx, e.modifiers.alt) : undefined)),
    )
    .child(partEl('mark', markEl(s.mark, t)))
    .child(
      partEl(
        'name',
        h_flex()
          .relative()
          .flex_1()
          .min_w(0)
          .flex_wrap()
          .children(words.slice(0, -1).map(word => nameWordEl(`${word}${NO_BREAK_SPACE}`)))
          .child(lastWordEl(nameWordEl(`${words.at(-1) ?? ''}${s.stall ? STALL_GAP : ''}`), [...stall, ...chevron])),
      ),
    )
  const textEls = [
    partEl('under', v_flex().children(s.under.map(l => lineEl(l.text, l.level === 'faint' ? faintOf(t) : t.muted)))),
    partEl('was', v_flex().children(s.was ? [lineEl(s.was, faintOf(t))] : [])),
  ]
  const headEls =
    s.opens === undefined
      ? [fillReachEl(nameEl, fillPadOf(s, p)), ...textEls]
      : [
          sessionLinkEl(
            fillReachEl(v_flex().id(scopedId(`open ${s.id}`, p)), fillPadOf(s, p))
              .child(nameEl.child(pageArrowEl(t.muted).ml(SMALL_GAP)))
              .children(textEls),
            { key: s.opens, line: s.id },
            p,
            isInert,
          ).rounded(fillOf(s, p).radius),
        ]

  return nestedEl(v_flex(), `indent ${s.id}`, s.depth, p)
    .pl(p.edge)
    .children(headEls)
    .when(s.buttons.length > 0, e =>
      e.child(
        partEl(
          'buttons',
          div().child(
            slidEl(
              buttonsEl(s.buttons, p, 0, isInert || areButtonsLeaving),
              `status buttons at ${s.id}`,
              nestedButtonsX(p.step),
              p,
            ),
          ),
        ),
      ),
    )
}
