import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { leastNameRoom } from '../../core/view/steps-owner'
import { systemTextPt } from '../../core/view/text-width'
import { STALL_GAP } from '../../core/view/status-page-parts'
import { nameWords } from '../../core/domain/status-limits'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Block, StatusLine } from './blocks'
import { CONTROL_GAP, END_SPACE, LINK_PAD, MARK_W, SMALL_GAP, colorOf, faintOf, nestedButtonsX } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { buttonsEl, fadeEl, lineEl, lineEndButtonEls, markEl, nestedEl, slidEl } from './paint-parts'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { swapPartFade } from './block-swap'
import type { StatusPart } from './block-swap'
import { FILL_PAD, ROW_FILL } from './paint-frame'
import { stepTintOf } from './paint-title-tint'
import { ruleLine } from './paint-notes'
import { pageArrowEl } from './paint-chevron'
import { numbersEl } from './paint-pr-number'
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

const nameColorOf = (level: StatusLine['nameLevel'], t: Theme) => (level === 'faint' ? faintOf(t) : t.muted)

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
    return fadeEl(el.id(name), name, fade.opacity, fade, p)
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
 * A label heading, as the goal's: its mark and label, ruled to its buttons. The buttons go to the next line, under the
 * label, when they do not fit, unless `isNameCut` cuts the label in a narrow pane. While its parts change, the parts
 * that change fade out, and then the new ones fade in (`partsOf`).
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
    .children(lineEndButtonEls(b.buttons, p, isInert || areButtonsLeaving, FILL_PAD))

  if (b.opens !== undefined) return sessionLabelEl(b, b.opens, buttons, p, isInert)
  const isNameCut = p.isNarrow && b.isNameCut === true
  const name = labelTextEl(b.text, b.count, isNameCut)

  return h_flex()
    .when(!isNameCut, e => e.flex_wrap())
    .pl(p.edge + (b.mark === null ? 0 : MARK_W))
    .pr(p.edge)
    .gap(CONTROL_GAP)
    .items_center()
    .child(
      h_flex()
        .min_w(0)
        .items_center()
        .when(b.mark !== null, e => e.ml(-MARK_W).child(partEl('mark', markEl(b.mark, t))))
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
  const fill = ROW_FILL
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

/**
 * A Status line. While its parts change, the parts that change fade out, and then the new ones fade in (`partsOf`).
 * Its indent springs, as `nestedEl` sets it.
 */
export function statusEl(s: StatusLine, p: Paint, isInert: boolean): Element {
  const { t } = p
  if (s.does !== undefined) return helpLineEl(s, s.does, p)
  const { partEl, areButtonsLeaving } = partsOf('status', s.id, s.mark, p)
  const changedTint = stepTintOf(s, p)
  const words = nameWords(s.name).map(word => word.replaceAll(' ', NO_BREAK_SPACE))
  const nameWordEl = (text: string) =>
    statusPartEl(text)
      .when(s.isBold, e => e.font_semibold())
      .when(s.nameLevel !== 'plain', e => e.text_color(nameColorOf(s.nameLevel, t)))
      .when(s.nameTone !== undefined, e => e.text_color(colorOf(t, s.nameTone ?? 'needsYou')))
      .when(changedTint !== null, e => e.text_color(changedTint ?? t.foreground))
  const stallWordEl = (text: string) => statusPartEl(text).text_color(colorOf(t, s.stall?.tone ?? 'muted'))
  const stallWords = s.stall?.isPhrase ? s.stall.text.split(' ') : s.stall ? [s.stall.text] : []
  const [firstStallWord] = stallWords
  const lastNameEl = nameWordEl(`${words.at(-1) ?? ''}${s.stall ? STALL_GAP : ''}`)
  const isLabelOfNumbers = (s.numbers?.length ?? 0) > 1
  const wordsEl = h_flex()
    .when(isLabelOfNumbers, e => e.flex_initial())
    .when(!isLabelOfNumbers, e => e.flex_1())
    .min_w(0)
    .flex_wrap()
    .items_start()
    .when(s.owner !== undefined, e => e.gap_x(CONTROL_GAP))
    .child(
      partEl(
        'name',
        h_flex()
          .relative()
          .flex_1()
          .min_w(0)
          .when(s.owner !== undefined, e => e.flex_basis(leastNameRoom(s.name, systemTextPt)))
          .flex_wrap()
          .children(words.slice(0, -1).map(word => nameWordEl(`${word}${NO_BREAK_SPACE}`)))
          .children(
            firstStallWord === undefined || stallWords.length === 1
              ? [lastWordEl(lastNameEl, stallWords.map(stallWordEl))]
              : [
                  lastWordEl(lastNameEl, [stallWordEl(`${firstStallWord}${NO_BREAK_SPACE}`)]),
                  ...stallWords.slice(1, -1).map(word => stallWordEl(`${word}${NO_BREAK_SPACE}`)),
                  stallWordEl(stallWords.at(-1) ?? ''),
                ],
          ),
      ),
    )
    .child(
      partEl(
        'owner',
        div()
          .flex_none()
          .max_w_full()
          .when(s.owner !== undefined, e =>
            e.text_color(colorOf(t, s.owner?.tone ?? 'muted')).child(s.owner?.text ?? ''),
          ),
      ),
    )
  const nameEl = h_flex()
    .items_start()
    .child(partEl('mark', markEl(s.mark, t)))
    .child(wordsEl)
    .child(partEl('numbers', s.numbers?.length ? numbersEl(s.numbers, p, isInert) : div()))
  const underColor = ({ level, isError }: StatusLine['under'][number]) =>
    isError ? colorOf(t, 'error') : level === 'faint' ? faintOf(t) : t.muted
  const textEls = [
    partEl('under', v_flex().children(s.under.map(l => lineEl(l.text, underColor(l))))),
    partEl('was', v_flex().children(s.was ? [lineEl(s.was, faintOf(t))] : [])),
  ]
  const headEls =
    s.opens === undefined
      ? [nameEl, ...textEls]
      : [
          sessionLinkEl(
            fillReachEl(v_flex().id(`open ${s.id}`), FILL_PAD)
              .child(nameEl.child(pageArrowEl(t.muted).ml(SMALL_GAP)))
              .children(textEls),
            { key: s.opens, line: s.id },
            p,
            isInert,
          ).rounded(ROW_FILL.radius),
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
