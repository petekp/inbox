import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { FILL_PAD_X_PT, MIN_TEXT_COLUMN_PT, SPACE_UNIT } from '../../core/view/layout'
import type { SessionKey } from '../../core/domain/session-tree'
import { HELP_COPY } from '../../core/view/help'
import { PAGE_ARROW_W, TERMINAL_ARROW, pageArrowEl, terminalArrowEl } from './paint-chevron'
import {
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  FILL_RADIUS,
  HELP_ICON,
  HELP_ICON_TEXT,
  SMALL_GAP,
  hoverFillOf,
  pressedFillOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { LEVEL_ALL } from './blocks'
import type { Page } from './nav-stack'
import type { Bar, Level } from './pane-pages'

/** The widest All's button draws a session's name, so a long one leaves the page's own title room. */
const HERE_MAX_W = 130

/**
 * The least of a long name that a level between All and the page shows, before it goes into the …, and that the page's own
 * name keeps beside the …, before the … goes too.
 */
const LEVEL_MIN_W = 12 * SPACE_UNIT

/** The least of a long name on All's button beside "All sessions", before the title shortens to "All". */
const HERE_MIN_W = 8 * SPACE_UNIT

/** About how wide one letter of the bar's text is. It only decides when levels go into the …, and never sizes a name. */
const LETTER_W = 7

/** How much faster a level's name gives up its width than the page's own name does, so the levels shorten first. */
const LEVEL_SHRINK = 1_000

const MORE = '…'

type BarParts = {
  bar: Bar
  isHelpShown: boolean
  /** Goes up to `page`, one of the pages above. */
  onBack: (page: Page, cx: Context) => void
  onHelp: (cx: Context) => void
  /** Goes to the page's terminal, when it is another terminal's inbox, or null. */
  onGo: ((cx: Context) => void) | null
  /** Opens the page of the session All's button names. */
  onHere: (key: SessionKey, cx: Context) => void
}

/** Help's icon: a question mark in a circle, in the color of the text around it. */
const helpIconEl = (t: Theme, isSelected: boolean): Element =>
  h_flex()
    .w(HELP_ICON)
    .h(HELP_ICON)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(HELP_ICON / 2)
    .border_1()
    .border_color(isSelected ? t.foreground : t.muted)
    .when(!isSelected, e => e.hover(s => s.border_color(t.foreground)))
    .text_size(HELP_ICON_TEXT)
    .font_semibold()
    .child(HELP_COPY.icon)

const fillButtonEl = (id: string, onClick: (cx: Context) => void, { t }: Paint) =>
  h_flex()
    .id(id)
    .h(BUTTON_H)
    .px(FILL_PAD_X_PT)
    .items_center()
    .rounded(FILL_RADIUS)
    .hover(s => s.bg(hoverFillOf(t)))
    .active(s => s.bg(pressedFillOf(t)))
    .on_click((_e, cx) => onClick(cx))

/** A button in the bar that takes its fill's left padding back, so its label starts where text with no fill would. */
const barButtonEl = (id: string, onClick: (cx: Context) => void, p: Paint) =>
  fillButtonEl(id, onClick, p).ml(-FILL_PAD_X_PT)

const nameWidthOf = (name: string, least: number): number => Math.min([...name].length * LETTER_W, least)

/** What the bar draws for the pages above: a page by its name, or the … that stands for the ones down to `page`. */
type PathStep = Level & { isMore: boolean }

/**
 * The steps of the path in a bar with `room` between the first fill's left edge and Help's fill. All always shows. The
 * levels under it go into one …, the highest first, while the rest would leave a name less than its least width. The …
 * itself goes when it would leave the page's name a few letters.
 */
export function pathSteps({ above, title }: Pick<Bar, 'above' | 'title'>, hasArrow: boolean, room: number): PathStep[] {
  const fillW = 2 * FILL_PAD_X_PT
  const levelWidth = ({ label }: Pick<Level, 'label'>) => fillW + nameWidthOf(label, LEVEL_MIN_W) + PAGE_ARROW_W
  const titleWidth = (least: number) =>
    fillW + nameWidthOf(title, least) + (hasArrow ? SMALL_GAP + TERMINAL_ARROW + CONTROL_GAP : 0)
  const all = above.filter(({ page }) => page.is === 'all')
  const between = above.filter(({ page }) => page.is !== 'all')
  const stepsWith = (left: number): PathStep[] => {
    const lowestLeft = between[left - 1]
    const more = lowestLeft ? [{ ...lowestLeft, isMore: true }] : []
    return [
      ...all.map(level => ({ ...level, isMore: false })),
      ...more,
      ...between.slice(left).map(level => ({ ...level, isMore: false })),
    ]
  }
  const isFit = (steps: PathStep[], leastTitle: number) => {
    const widths = steps.map(step => levelWidth({ label: step.isMore ? MORE : step.label }))
    return widths.reduce((sum, w) => sum + w, titleWidth(leastTitle)) <= room
  }
  const fitting = [...between.keys()].map(stepsWith).find(steps => isFit(steps, MIN_TEXT_COLUMN_PT))
  const shortest = stepsWith(between.length)

  return fitting ?? (isFit(shortest, LEVEL_MIN_W) ? shortest : stepsWith(0).slice(0, all.length))
}

/** Whether All's whole title leaves the button after it room for a few letters, in the room `pathSteps` takes. */
export function isAllTitleWhole(title: string, hereLabel: string, room: number): boolean {
  const hereWidth = 2 * (CONTROL_GAP + FILL_PAD_X_PT) + nameWidthOf(hereLabel, HERE_MIN_W) + SMALL_GAP + PAGE_ARROW_W
  return FILL_PAD_X_PT + [...title].length * LETTER_W + hereWidth <= room
}

/**
 * A page above, as a muted button with a › after it. All, a short name and the … keep their width. A long name shortens
 * before the page's own does. The nearest page keeps one id, whatever its name, since the way back is always there.
 */
function levelEl(
  step: PathStep,
  isNearest: boolean,
  isFirst: boolean,
  onBack: BarParts['onBack'],
  p: Paint,
): Element[] {
  const { page, label, isMore } = step
  const text = isMore ? MORE : label
  const isShort = isMore || page.is === 'all' || nameWidthOf(label, LEVEL_MIN_W) < LEVEL_MIN_W
  const id = isNearest ? 'back' : `back to ${page.is === 'session' ? page.key : page.is}`

  return [
    fillButtonEl(id, cx => onBack(page, cx), p)
      .when(isFirst, e => e.ml(-FILL_PAD_X_PT))
      .when(isShort, e => e.flex_none())
      .when(!isShort, e => e.flex_shrink(LEVEL_SHRINK).min_w(2 * FILL_PAD_X_PT + LEVEL_MIN_W))
      .text_color(p.t.muted)
      .accessibility_label(`Back to ${label}`)
      .when(isMore, e => e.tooltip(label))
      .child(div().min_w(0).truncate().child(text)),
    pageArrowEl(p.t.muted),
  ]
}

/** All's button, which opens the page of the session on the terminal the look follows. */
const hereEl = ({ key, label }: NonNullable<Bar['here']>, onHere: BarParts['onHere'], p: Paint): Element =>
  fillButtonEl('page-here', cx => onHere(key, cx), p)
    .min_w(0)
    .mx(CONTROL_GAP)
    .gap(SMALL_GAP)
    .text_color(p.t.muted)
    .accessibility_label(`Open ${label}, the inbox of this terminal`)
    .child(div().min_w(0).max_w(HERE_MAX_W).truncate().child(label))
    .child(pageArrowEl(p.t.muted))

/** The page's name. A long one is cut. */
const nameEl = (name: string): Element => div().id('page-title').min_w(0).truncate().font_semibold().child(name)

/**
 * The name of another terminal's session, with a ↗ after it that always shows. The whole button goes to that terminal.
 * A bright copy of the ↗ over the button fades in on hover, since the kit styles an element only on its own hover.
 */
const goThereEl = (name: string, onGo: NonNullable<BarParts['onGo']>, p: Paint): Element =>
  barButtonEl('go-there', onGo, p)
    .relative()
    .min_w(0)
    .gap(SMALL_GAP)
    .accessibility_label(`${name}, go to its terminal`)
    .child(nameEl(name))
    .child(terminalArrowEl(p.t.muted))
    .child(
      h_flex()
        .id('go-there bright')
        .absolute()
        .top(0)
        .bottom(0)
        .left(0)
        .right(0)
        .pr(FILL_PAD_X_PT)
        .items_center()
        .justify_end()
        .opacity(0)
        .hover(s => s.opacity(1))
        .child(terminalArrowEl(p.t.foreground)),
    )

/**
 * The bar at the top of every page: the pages above it, the page's name and Help. On another terminal's inbox the name is
 * the button that goes there. On All, a button before Help opens the inbox of the terminal the look follows, and the title
 * shortens to "All" where that button would have no room. The first name starts at the list's left edge. The page's name
 * is cut before its ↗, or at Help's fill, whose padding is the space before its icon.
 */
export function barEl(parts: BarParts, p: Paint): Element {
  const { bar, isHelpShown, onBack, onHelp, onGo, onHere } = parts
  const { t } = p
  const helpW = HELP_ICON + 2 * FILL_PAD_X_PT
  const room = p.tabRowRoom - helpW
  const steps = pathSteps(bar, onGo !== null, room)
  const hasPath = steps.length > 0
  const isTitleWhole = bar.here === null || isAllTitleWhole(bar.title, bar.here.label, room)
  const title = isTitleWhole ? bar.title : LEVEL_ALL

  return h_flex()
    .id('page-bar')
    .flex_none()
    .px(EDGE)
    .py(CONTROL_GAP)
    .items_center()
    .children(steps.flatMap((step, at) => levelEl(step, at === steps.length - 1, at === 0, onBack, p)))
    .child(
      h_flex()
        .min_w(0)
        .items_center()
        .when(hasPath, e => e.pl(FILL_PAD_X_PT))
        .when(bar.here !== null, e => e.flex_none())
        .when(onGo !== null, e => e.mr(CONTROL_GAP))
        .child(onGo ? goThereEl(title, onGo, p) : nameEl(title)),
    )
    .child(div().flex_1())
    .children(bar.here ? [hereEl(bar.here, onHere, p)] : [])
    .child(
      h_flex()
        .id('help')
        .flex_none()
        .h(BUTTON_H)
        .px(FILL_PAD_X_PT)
        .mr(-FILL_PAD_X_PT)
        .items_center()
        .rounded(FILL_RADIUS)
        .accessibility_label(HELP_COPY.name)
        .when(isHelpShown, e => e.text_color(t.foreground))
        .when(!isHelpShown, e =>
          e
            .text_color(t.muted)
            .hover(s => s.text_color(t.foreground))
            .active(s => s.text_color(t.foreground).bg(pressedFillOf(t))),
        )
        .on_click((_e, cx) => onHelp(cx))
        .child(helpIconEl(t, isHelpShown)),
    )
}
