import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { MIN_TEXT_COLUMN_PT, NAME_TO_TEXT_PT, SPACE_UNIT } from '../../core/view/layout'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import { foldOf } from './fold-all'
import { PAGE_ARROW_W, foldChevronEl, pageArrowEl } from './paint-chevron'
import { padOf } from './paint-gaps'
import { smallGoalBarEl } from './paint-goal-bar'
import { nestedEl } from './paint-parts'
import { pressLayers } from './paint-press-layers'
import { partsOf } from './paint-status-line'
import {
  CONTROL_GAP,
  HEAD_LINE,
  HEAD_LINE_PT,
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  MARK_W,
  colorOf,
  faintOf,
  supportingOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { GoalBlock, ProjectBlock, WorkBlock } from './project-block'

const DOT_SIZE = 2 * SPACE_UNIT

/** A green dot that pulses while a session works, and a hollow ring while none does. */
const dotEl = (isWorking: boolean, t: Theme): Element => {
  const dot = div()
    .w(DOT_SIZE)
    .h(DOT_SIZE)
    .rounded(DOT_SIZE / 2)

  return h_flex()
    .flex_none()
    .w(MARK_W)
    .h(LINE_HEIGHT)
    .items_center()
    .child(
      isWorking
        ? dot.bg(colorOf(t, 'success')).loop('opacity', { from: 1, to: 0.3, period: RUNNING_PULSE_MS })
        : dot.border(1).border_color(faintOf(t)),
    )
}

/**
 * The words after a name. With `room`, the longer words they took the place of, they keep its lines and its width: it is
 * laid out unseen, and they draw over it.
 */
function asideEl(words: string | null, room: string | undefined, styled: (text: string) => Element): Element {
  if (room === undefined) return styled(words ?? '')

  return div()
    .relative()
    .min_w(0)
    .max_w_full()
    .child(styled(room).opacity(0))
    .child(
      styled(words ?? '')
        .absolute()
        .top(0)
        .left(0)
        .right(0),
    )
}

/** A project's name. With one session, the whole line opens its page. */
export function projectEl(b: ProjectBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { opens } = b
  const { partEl } = partsOf('project', b.id, null, p)
  const line = h_flex()
    .pl(p.edge)
    .pr(p.edge)
    .py(padOf(b))
    .items_start()
    .text_size(HEAD_TEXT)
    .line_height(HEAD_LINE)
    .child(partEl('name', div().min_w(0).whitespace_normal().font_semibold().child(b.name)))
    .child(
      partEl(
        'owner',
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(t.muted)
          .when(b.owner !== null, e => e.ml(CONTROL_GAP).child(b.owner ?? '')),
      ),
    )
    .when(opens !== null, e => e.child(pageArrowEl(faintOf(t)).h(HEAD_LINE_PT).ml(INSET)))
  if (opens === null) return line
  const layers = pressLayers(
    {
      b,
      label: `Open: ${b.name}`,
      press: cx => p.open(opens, cx, b.id),
      turns: null,
      isSelected: false,
      isCameFrom: p.leftKey === opens,
    },
    [],
    p,
    isInert,
  )

  return div().relative().child(layers.under).child(line)
}

/** A goal, with its bar at the line's end, or under it in a narrow pane. */
export function goalEl(b: GoalBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('goal', b.id, null, p)
  const { toggle } = b
  const words = h_flex()
    .flex_1()
    .min_w(0)
    .flex_wrap()
    .items_start()
    .when((b.originRoom ?? b.origin) !== null, e => e.gap_x(CONTROL_GAP))
    .child(partEl('name', div().min_w(0).max_w_full().whitespace_normal().text_color(supportingOf(t)).child(b.text)))
    .child(
      partEl(
        'owner',
        asideEl(b.origin, b.originRoom, text =>
          div().min_w(0).max_w_full().whitespace_normal().text_color(t.muted).child(text),
        ),
      ),
    )
  const bar = b.bar === null ? [] : [smallGoalBarEl(b.id, b.bar, p)]
  const line = p.isNarrow
    ? v_flex().child(words).children(bar)
    : h_flex().items_start().gap(INSET).child(words).children(bar)
  const drawn = line.pl(p.edge).pr(p.edge).py(padOf(b))
  if (toggle === null) return drawn
  const layers = pressLayers(
    {
      b,
      label: [b.text, b.bar?.label].filter(Boolean).join(', '),
      press: (cx, isAll) => p.press(toggle, cx, isAll),
      turns: foldOf(toggle.does),
      isSelected: false,
      isCameFrom: false,
    },
    [],
    p,
    isInert,
  )

  return div().relative().child(layers.under).child(drawn)
}

/**
 * A named line says its name, then what it does now, cut before the arrow. In a narrow pane what it does goes on a line
 * of its own when it does not fit beside the name. A line that only leads to a session's page has no mark, and one with
 * no name starts at the panel's edge. A step wraps.
 * The › of a page sits at the line's end, and the chevron of a fold after its words, as every fold's does.
 */
export function workEl(b: WorkBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('work', b.id, null, p)
  const { opens, toggle } = b
  const isSentenceLink = b.isLink && b.name === null
  const isStep = b.name === null && !b.isLink
  const isSentenceToPress = isSentenceLink && opens !== null
  const text = div()
    .text_color(isStep ? t.foreground : isSentenceToPress ? supportingOf(t) : t.muted)
    .child(b.text)
  const nameEl = (name: string) =>
    div()
      .min_w(0)
      .truncate()
      .when(b.isLink, e => e.text_color(supportingOf(t)))
      .when(!b.isLink, e => e.font_medium())
      .child(name)
  const words =
    b.name === null
      ? partEl('under', text.whitespace_normal()).flex_1().min_w(0)
      : h_flex()
          .flex_1()
          .min_w(0)
          .flex_wrap()
          .items_start()
          .gap_x(NAME_TO_TEXT_PT)
          .child(
            h_flex()
              .min_w(0)
              .max_w_full()
              .child(partEl('name', nameEl(b.name)))
              .child(
                partEl(
                  'owner',
                  asideEl(b.aside, b.asideRoom, text => div().min_w(0).truncate().text_color(t.muted).child(text)).when(
                    (b.asideRoom ?? b.aside) !== null,
                    e => e.ml(CONTROL_GAP),
                  ),
                ),
              ),
          )
          .when(b.text !== '' || toggle !== null, e =>
            e.child(
              h_flex()
                .flex_1()
                .min_w(MIN_TEXT_COLUMN_PT)
                .child(partEl('under', text.min_w(0).truncate()))
                .when(toggle !== null, el =>
                  el.child(foldChevronEl(t, { isOpen: b.isUnfolded, isLive: false }).mr(-PAGE_ARROW_W)),
                ),
            ),
          )
  const line = nestedEl(h_flex(), `indent ${b.id}`, b.depth, p)
    .pl(p.edge)
    .py(padOf(b))
    .items_start()
    .when(!isSentenceLink, e => e.child(partEl('mark', b.isLink ? div().flex_none().w(MARK_W) : dotEl(b.isWorking, t))))
    .child(words)
    .when(opens !== null, e => e.child(pageArrowEl(faintOf(t)).ml(INSET)))
  const press = (cx: Parameters<Paint['open']>[1], isAll: boolean) => {
    if (toggle) p.press(toggle, cx, isAll)
    else if (opens) p.open(opens, cx, b.id)
  }
  const isPressable = opens !== null || toggle !== null
  if (!isPressable) return line
  const activity = isSentenceLink ? null : b.isWorking ? 'working' : 'not working'
  const label = [b.name, b.aside, b.text, activity].filter(Boolean).join(', ')
  const isCameFrom = opens !== null && p.leftKey === opens && b.isMarkedElsewhere !== true
  const turns = foldOf(toggle?.does)
  const layers = pressLayers({ b, label, press, turns, isSelected: b.isSelected, isCameFrom }, [], p, isInert)

  return div().relative().child(layers.under).child(line)
}
