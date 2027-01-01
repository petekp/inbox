import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { DECIDED_ID } from '../../core/view/decided-line'
import { enterDelayMs } from '../../core/view/row-motion'
import type { Block, Button, PrBlock } from './blocks'
import type { LineBlock } from './note-block'
import { foldOf } from './fold-all'
import {
  BUTTON_H,
  CONTROL_GAP,
  FILL_RADIUS,
  INSET,
  INSIDE_GAP,
  LIST_GAP,
  SMALL_GAP,
  colorOf,
  faintOf,
  pressedFillOf,
} from './paint-theme'
import { fieldEl } from './paint-field'
import { FILL_PAD } from './paint-frame'
import { emptyEl } from './paint-empty'
import { buttonEl, buttonsEl, fadeEl, lineEl, lineEndButtonEls, nestedEl } from './paint-parts'
import { goalEl, projectEl, workEl } from './paint-project'
import { foldChevronEl } from './paint-chevron'
import { labelEl, lastWordEl, statusEl, statusPartEl } from './paint-status-line'
import { contentBoxId } from './box-heights'
import { sizeEl } from './paint-space'
import { padOf } from './paint-gaps'
import { rowEl } from './paint-row'
import { prHeadId } from './heights'
import { prStatusEl, prTailEls } from './paint-pr-status'
import type { PrLine } from './pr-status'
import type { Paint, Theme } from './paint-theme'
import { bannerEl, bannerFillOf } from './paint-chrome'
import { lineInsetOf, noteEl, ruleEl } from './paint-notes'
import { partedEl } from './paint-parted'
import { choiceEl, choiceReasonEl } from './paint-choice'
import { resultEl } from './paint-result'
import { sinceEl } from './paint-since'
import { feedbackEl, wordEls } from './paint-text'
import { warningBoxEl } from './paint-warning'
import { countFade } from './count-left'
import type { CountLeft } from './count-left'

/**
 * A PR's title, with its number muted at the line's right end, then where it stands, and its buttons at the same edge.
 * In a narrow pane the number leads the status line instead, so the title keeps its width. Among a goal's rows it starts
 * where their text does.
 */
function prEl(b: PrBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const title = h_flex()
    .items_start()
    .child(div().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.title))
    .when(!p.isNarrow, e => e.child(div().flex_none().ml(INSET).text_color(t.muted).child(b.number)))
  const statusParts = (l: PrLine) => [
    ...(p.isNarrow ? [div().flex_none().text_color(t.muted).child(b.number)] : []),
    ...(l.status ? [statusPartEl(l.status.text).text_color(colorOf(t, l.status.tone))] : []),
    ...l.unlisted.map(u => statusPartEl(u).text_color(t.muted)),
  ]
  const tail = prTailEls(b, p, {
    error: text => lineEl(text, t.ansi1, 0),
    buttons: (buttons, isGoing, shown) => buttonsEl(buttons, p, 0, x => isInert || isGoing(x), CONTROL_GAP, shown),
    result: f => feedbackEl(b.id, f, p),
  })
  const warning = warningBoxEl(b.id, b.warning, p, text => lineEl(text, colorOf(t, 'error'), 0).pt(CONTROL_GAP))

  return v_flex()
    .pl(p.edge)
    .pr(p.edge)
    .child(sizeEl(prHeadId(b.id), p, title))
    .child(
      prStatusEl(b, p, l =>
        div()
          .pt(INSIDE_GAP)
          .child(partedEl(statusParts(l), t.muted)),
      ),
    )
    .children([...tail.slice(0, 1), warning, ...tail.slice(1)])
}

/** A line of text with its buttons after it, under the stopped warning when it has one. */
function textLineEl(b: LineBlock, p: Paint, isInert: boolean): Element {
  const { t } = p

  return v_flex()
    .pl(p.edge)
    .pr(p.edge)
    .child(warningBoxEl(b.id, b.warning ?? null, p, text => lineEl(text, colorOf(t, 'error'), 0).pb(LIST_GAP)))
    .child(
      h_flex()
        .gap(CONTROL_GAP)
        .items_center()
        .when(b.areButtonsFirst !== true, e =>
          e.child(
            div()
              .flex_1()
              .min_w(0)
              .whitespace_normal()
              .child(b.text ?? ''),
          ),
        )
        .when(b.buttons.length > 0, e =>
          e.child(
            h_flex()
              .flex_none()
              .gap(CONTROL_GAP)
              .children(lineEndButtonEls(b.buttons, p, isInert, FILL_PAD)),
          ),
        ),
    )
    .when(b.under !== null, e => e.child(lineEl(b.under ?? '', t.muted, 0)))
    .when(b.feedback !== null, e => e.child(feedbackEl(b.id, b.feedback!, p)))
}

/**
 * A heading's count after its text. A count that goes fades out over `LEAVE_FADE_MS` from the draw after it went, so
 * it never drops in one frame, and one that comes back while it fades out fades back in from where it is.
 */
function countEls(b: Extract<Block, { kind: 'heading' }>, left: CountLeft | null, p: Paint): Element[] {
  const fade = countFade(b.count, left, p.now)
  if (fade === null) return []
  const name = `count ${b.id}`
  const el = div().id(name).pl(SMALL_GAP).text_color(p.t.muted).child(`${fade.count}`)

  return [fadeEl(el, name, fade.opacity, fade, p)]
}

/** A group's heading, which starts at the edge, where its rows' marks do. A label heading draws as `labelEl` gives it. */
function headingEl(b: Extract<Block, { kind: 'heading' }>, p: Paint, isInert: boolean): Element {
  if (b.isLabel) return labelEl(b, p, isInert)
  const { t } = p
  if (b.aside !== undefined)
    return h_flex()
      .flex_wrap()
      .justify_between()
      .gap_x(INSET)
      .pl(p.edge)
      .pr(p.edge)
      .child(div().flex_none().font_semibold().child(b.text))
      .child(div().flex_none().font_family(p.mono).text_color(t.muted).child(b.aside))
  const buttons = h_flex()
    .flex_none()
    .gap(CONTROL_GAP)
    .items_center()
    .children(lineEndButtonEls(b.buttons, p, isInert, FILL_PAD))

  return h_flex()
    .pl(p.edge)
    .pr(p.edge)
    .items_center()
    .when(b.result !== undefined, e => e.min_h(BUTTON_H))
    .child(div().min_w(0).whitespace_normal().font_semibold().child(b.text))
    .children(countEls(b, p.motion.get(b.id)?.countLeft ?? null, p))
    .child(div().flex_1())
    .when(b.result !== undefined, e =>
      e.child(
        div()
          .flex_none()
          .ml(INSET)
          .child(
            partedEl(
              (b.result ?? []).map(r => div().text_color(colorOf(t, r.tone)).child(r.text)),
              faintOf(t),
            ),
          ),
      ),
    )
    .child(buttons)
}

/**
 * A fold's name as the words of a wrapping row, its last word and the chevron one item (`lastWordEl`), so the chevron
 * follows the last word on that word's line, or drops below a word that fills its line.
 */
function namedFoldEl(text: string, chevron: Element, color: Theme[keyof Theme]): Element {
  const words = text.split(' ').filter(word => word)

  return h_flex()
    .flex_wrap()
    .min_w(0)
    .children([
      ...wordEls(words.slice(0, -1).join(' '), color),
      lastWordEl(statusPartEl(words.at(-1) ?? '').text_color(color), [chevron]),
    ])
}

function foldEl(b: Extract<Block, { kind: 'fold' }>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const press: Button = {
    id: b.id,
    label: b.text,
    emphasis: 'quiet',
    isOut: false,
    hotkey: null,
    does: { is: 'view', change: b.change },
  }
  const chevron = foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert })
  const text = namedFoldEl(b.text, chevron, b.isPlain ? t.foreground : t.muted)

  const line = h_flex()
    .id(`fold press ${b.id}`)
    .min_w(0)
    .items_start()
    .px(FILL_PAD)
    .mx(-FILL_PAD)
    .rounded(FILL_RADIUS)
    .text_color(t.muted)
    .accessibility_label(b.text)
    .when(!isInert, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => {
          if (p.takesClick(e, foldOf(press.does))) p.press(press, cx, e.modifiers.alt)
        }),
    )
    .child(text)

  return nestedEl(h_flex(), `fold ${b.id}`, b.depth, p, lineInsetOf(b.isAtEdge === true))
    .pl(p.edge)
    .py(padOf(b))
    .when(b.id === DECIDED_ID && !isInert, e => e.on_hover((isOver, cx) => p.overNote(b.id, isOver, cx)))
    .items_start()
    .child(line)
}

/**
 * A rule from edge to edge, between two groups or two PRs, so the marks of the group below sit inside the break. A
 * labelled one starts its label where text after a mark starts.
 */
export function blockEl(b: Block, p: Paint): Element {
  const { t } = p
  const m = p.motion.get(b.id)
  const isLeaving = m?.state === 'leaving'
  const isInert = isLeaving || (m?.blockSwap?.isOut === true && m.blockSwap.parts === null)
  if (b.kind === 'row') return rowEl(b, p)
  if (b.kind === 'status') return statusEl(b, p, isLeaving)
  if (b.kind === 'project') return projectEl(b, p, isInert)
  if (b.kind === 'goal') return goalEl(b, p, isInert)
  if (b.kind === 'work') return workEl(b, p, isInert)
  if (b.kind === 'pr') return prEl(b, p, isInert)
  if (b.kind === 'line') return textLineEl(b, p, isInert)
  if (b.kind === 'heading') return headingEl(b, p, isInert)
  if (b.kind === 'empty') return emptyEl(b, p, isInert)
  if (b.kind === 'fold') return foldEl(b, p, isInert)
  if (b.kind === 'since') return sinceEl(b, p, isInert)
  if (b.kind === 'choice') return choiceEl(b, p, isInert)
  if (b.kind === 'choice-reason') return choiceReasonEl(b, p, isInert)
  if (b.kind === 'result') return resultEl(b, p, isInert)
  if (b.kind === 'rule') return ruleEl(b, p)
  if (b.kind === 'field') {
    const isShownAsOpening = m?.state === 'entering' && m.box !== null && m.fadeMs === 0
    const keepsButtonsFade = isLeaving ? { isOpen: true, startsAt: p.now } : null
    const height = p.heights.get(b.id)
    const startsAt = (p.boxes.at(contentBoxId(b.id, m)) ?? p.now) + enterDelayMs(height ?? 0)
    const opening = isShownAsOpening ? { isOpen: m.box === 'open' && height !== undefined, startsAt } : keepsButtonsFade

    return nestedEl(div(), `indent ${b.id}`, 0, p, lineInsetOf(b.isAtEdge))
      .pl(p.edge)
      .child(fieldEl(b.field, p, 0, isLeaving, opening))
  }
  if (b.kind === 'note')
    return noteEl(
      b,
      p,
      (b.buttons ?? []).map(x => buttonEl(x, p, isLeaving)),
      b.feedback ? [feedbackEl(b.id, b.feedback, p)] : [],
    )
  if (b.kind === 'caption') return div().pl(p.edge).pr(p.edge).text_color(t.muted).child(b.text)
  if (b.kind === 'banner')
    return bannerEl(
      b.banner,
      p,
      b.buttons.map(x => buttonEl(x, p, isInert, false, bannerFillOf(b.banner, t))),
      b.feedback ? feedbackEl(b.id, b.feedback, p) : null,
      b.after,
      b.areButtonsUnder === true,
    )

  return div()
}
