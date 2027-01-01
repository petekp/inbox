import {
  BUTTON_LABEL,
  contrastRatio,
  DARK_TONES,
  faintOver,
  FILLED_STATE_SHARE,
  fillWithin,
  LIGHT_TONES,
  SELECTED_FILL_CONTRAST,
  STATE_FILL_CONTRAST,
  supportingOver,
} from '../../core/view/tones'
import { isSupportingPart } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import {
  BANNER_GAP_PT,
  BUTTON_BORDER_PT,
  BUTTON_PAD_X_PT,
  CHILD_GAP_PT,
  CONTROL_GAP_PT,
  EDGE_PT,
  HEAD_GAP_PT,
  LIST_MARGIN_PT,
  INSIDE_GAP_PT,
  ITEM_GAP_PT,
  LINE_PT,
  LIST_GAP_PT,
  MARK_PT,
  SECTION_GAP_PT,
  SPACE_UNIT,
  TEXT_PILL_PAD_X_PT,
  FILL_INSET_PT,
  GOAL_GAP_PT,
  FILL_RADIUS_PT,
  STATUS_INDENT_PT,
  actionsOutdent,
  indentStep,
} from '../../core/view/layout'
import { SCROLL_FADE_PT } from '../../core/view/scroll-fades'
import type { ClosedSeen, NewRows } from '../../core/view/arrivals'
import type { ClickEvent, Context } from 'gpui-kit'
import type { TextareaState } from 'gpui-base'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import type { Button, Tone } from './blocks'
import type { Sizes } from './heights'
import type { ListItem, ListPart } from './near-view'
import type { RowMotion } from './motion'
import type { TimeLeft } from './time-left'
import type { BoxAims } from './box-aims'
import type { WrapsAt } from './inset-wraps'
import type { HeldFades } from './held-fades'
import type { UnseenSpace } from './unseen-space'

type Color = `#${string}`

/** The theme colors the look draws with. Every Herdr theme names each of them, light or dark. */
export type Theme = Record<
  | 'foreground'
  | 'background'
  | 'raised'
  | 'border'
  | 'input'
  | 'hover'
  | 'selected'
  | 'solid'
  | 'solid_foreground'
  | 'muted'
  | 'done'
  | 'ansi1'
  | 'ansi2'
  | 'ansi3'
  | 'ansi4'
  | 'ansi5'
  | 'ansi6',
  Color
>

/**
 * Warnings take the theme's yellow. Needs-you takes the shared orange of `core/view/tones.ts`, as tasks take the shared violet,
 * so a question's mark does not read as a warning. Findings, PRs and errors take
 * its magenta, cyan and red, and a notice its blue, as the terminal look takes its theme's. An issue takes the red
 * of an error. Done takes the color Herdr's sidebar gives an agent that is done. A met goal and a ready PR take the success
 * green, as an opportunity does: the theme's green, which each theme picks to read on its own background. A working mark takes the
 * theme's text color.
 */
const TONE_COLORS: Record<Exclude<Tone, 'tasks' | 'needsYou' | null>, keyof Theme> = {
  issue: 'ansi1',
  notice: 'ansi4',
  warning: 'ansi3',
  findings: 'ansi5',
  prs: 'ansi6',
  done: 'done',
  success: 'ansi2',
  opportunity: 'ansi2',
  working: 'foreground',
  error: 'ansi1',
  muted: 'muted',
}

const isLightTheme = (t: Theme) => {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(t.background.slice(at, at + 2), 16))

  return (r! * 299 + g! * 587 + b! * 114) / 1000 > 128
}

/** Tasks and needs-you take the shared violet and orange of `core/view/tones.ts`, which no Herdr theme names, in the light or dark form the theme's background calls for. */
export const colorOf = (t: Theme, tone: Tone): Color =>
  tone === 'tasks' || tone === 'needsYou'
    ? ((isLightTheme(t) ? LIGHT_TONES : DARK_TONES)[tone] as Color)
    : t[tone === null ? 'foreground' : TONE_COLORS[tone]]

/**
 * The faint text level in `t`: its muted color, made opaque, faded toward its background, as `faintOver` gives it. Over
 * `under`, laid over the background, where the text sits in a box with a translucent color of its own, as a selected
 * row's, the way `lineColor` draws a connector there.
 */
export function faintOf(t: Theme, under: Theme[keyof Theme] = t.background): Color {
  const page = flatten(under, t.background)
  const muted = flatten(t.muted, page)

  return searchedOnce(`faint ${muted} ${page}`, () => faintOver(muted, page))
}

/**
 * A color that takes a search to find. A draw uses the same few many times, so each `name` is searched for once. A
 * theme change brings new names, and all are forgotten once there are more than a few themes' worth.
 */
function searchedOnce(name: string, search: () => string): Color {
  const known = SEARCHED.get(name)
  if (known !== undefined) return known
  if (SEARCHED.size >= SEARCHED_MAX) SEARCHED.clear()
  const found = search() as Color
  SEARCHED.set(name, found)

  return found
}
const SEARCHED = new Map<string, Color>()
const SEARCHED_MAX = 64

/**
 * The supporting text level in `t`: its muted color moved toward its text color, as `supportingOver` gives it, both
 * made opaque over `under` laid over the background, as `faintOf` takes it.
 */
export function supportingOf(t: Theme, under: Theme[keyof Theme] = t.background): Color {
  const page = flatten(under, t.background)

  return supportingOver(flatten(t.muted, page), flatten(t.foreground, page)) as Color
}

/** The label of a quiet button, at the level `BUTTON_LABEL` names. */
export const quietLabelOf = (t: Theme, under?: Theme[keyof Theme]): Color =>
  ({ supporting: supportingOf })[BUTTON_LABEL.quietLevel](t, under)

/** A line's text color under a row's title: the supporting level for a part `isSupportingPart` names, else its tone. */
export const bodyTextColor = (t: Theme, l: { part?: RowPart; tone: Tone }, under: Theme[keyof Theme]): Color =>
  l.part && isSupportingPart(l.part) ? supportingOf(t, under) : colorOf(t, l.tone)

/** A theme color at a share of its strength, for a banner's fill and border. Tone colors are opaque `#rrggbb`. */
export const tint = (c: Color, share: number): Color =>
  `${c.slice(0, 7)}${Math.round(share * 255)
    .toString(16)
    .padStart(2, '0')}` as Color

const TIME_LEFT_DARK_SHARE = 0.12
const TIME_LEFT_LIGHT_SHARE = 0.2

/** The fill of a timed button's time left: the text color at the share that shows on the theme's background, as the Codex tab's Undo does in dark. */
export const timeLeftFillOf = (t: Theme): Color =>
  tint(t.foreground, isLightTheme(t) ? TIME_LEFT_LIGHT_SHARE : TIME_LEFT_DARK_SHARE)

/** A theme's own fill, brought down to `max` contrast on its background where the theme draws it stronger. */
const fillOf = (t: Theme, fill: Color, max: number): Color =>
  searchedOnce(`fill ${fill} ${t.background} ${max}`, () => {
    const isWithin = contrastRatio(flatten(fill, t.background), t.background) <= max

    return isWithin ? fill : fillWithin(fill.slice(0, 7), t.background, max)
  })

/** The fill of the selected row, and of a control under the pointer: the theme's own, within the limits every look keeps. */
export const selectedFillOf = (t: Theme): Color => fillOf(t, t.selected, SELECTED_FILL_CONTRAST.max)
export const hoverFillOf = (t: Theme): Color => fillOf(t, t.hover, STATE_FILL_CONTRAST.hoverMax)

/** The fill of a control the pointer holds down: the text color, one step past the hover. */
export function pressedFillOf(t: Theme): Color {
  const hover = flatten(hoverFillOf(t), t.background)

  return searchedOnce(`held ${hover} ${t.foreground} ${t.background}`, () => {
    const { step, heldMax } = STATE_FILL_CONTRAST

    return fillWithin(t.foreground, t.background, Math.min(contrastRatio(hover, t.background) * step, heldMax))
  })
}

/** The held fill of a control that rests on `fill`, such as a selected row: one step past that fill. */
export function pressedOverOf(t: Pick<Theme, 'background' | 'foreground'>, fill: Color): Color {
  const under = flatten(fill, t.background)

  return searchedOnce(`held over ${under} ${t.foreground}`, () =>
    flatten(fillWithin(t.foreground, under, STATE_FILL_CONTRAST.step) as Color, under),
  )
}

/** A filled button's fill under the pointer, and held down, moved toward the background as the Codex tab's is. */
export const filledHoverOf = (t: Theme): Color => mixInto(t.solid, t.background, 1 - FILLED_STATE_SHARE.hover)
export const filledPressedOf = (t: Theme): Color => mixInto(t.solid, t.background, 1 - FILLED_STATE_SHARE.held)

/** `c` laid over `under` at `c`'s own alpha, as one opaque color. A theme's `selected` and `hover` are translucent. */
export function flatten(c: Color, under: Color): Color {
  const alpha = c.length > 7 ? parseInt(c.slice(7, 9), 16) / 255 : 1

  return alpha === 1 ? (c.slice(0, 7) as Color) : mixInto(c.slice(0, 7) as Color, under, alpha)
}

/**
 * `c` at a share of its strength mixed into `under`, as one opaque color. Two strokes in it that meet then draw no
 * darker or brighter point, as two translucent strokes would.
 */
export function mixInto(c: Color, under: Color, share: number): Color {
  const name = `${c} ${under} ${share}`
  const mixed = MIXED.get(name) ?? mix(c, under, share)
  MIXED.set(name, mixed)

  return mixed
}

/** The colors mixed so far. The theme's colors and the look's fixed shares decide them, so there are few. */
const MIXED = new Map<string, Color>()

function mix(c: Color, under: Color, share: number): Color {
  const channel = (at: number) =>
    Math.round(parseInt(c.slice(at, at + 2), 16) * share + parseInt(under.slice(at, at + 2), 16) * (1 - share))

  return `#${[1, 3, 5].map(at => channel(at).toString(16).padStart(2, '0')).join('')}` as Color
}

/**
 * The look's text sizes and line heights: one text size, and the Status page's head. gpui reads a bare number given to
 * `line_height` as a multiplier, so the line heights are px strings.
 */
export const TEXT = 13
export const LINE_HEIGHT = LINE_PT
export const LINE = `${LINE_HEIGHT}px`
export const HEAD_TEXT = 15
export const HEAD_LINE_PT = 24
export const HEAD_LINE = `${HEAD_LINE_PT}px`

// The spacing roles, each a step of the shared scale in `core/view/layout.ts`, so every look spaces its blocks alike. The
// vertical gaps rise from `INSIDE_GAP` to `SECTION_GAP`, so space shows what belongs together.
/** A title to each line under it, and the head's title to its notes. */
export const INSIDE_GAP = INSIDE_GAP_PT
/** Two one-line items of a list, as a subject's later children or two Help lines. */
export const LIST_GAP = LIST_GAP_PT
/** Two Status items nested under one parent, when either has more than one line, and the parts of a question's tree. */
export const CHILD_GAP = CHILD_GAP_PT
/** Two Status items when either has more than one line. */
export const ITEM_GAP = ITEM_GAP_PT
/** Two goals of one project on All. */
export const GOAL_GAP = GOAL_GAP_PT
/** A heading to what it heads, so it reads as that part's label. */
export const HEAD_GAP = HEAD_GAP_PT
/** A list's rows to its group's title above, from the title's line. */
export const LIST_MARGIN = LIST_MARGIN_PT
/** Text to the buttons under it, and one button to the next. */
export const CONTROL_GAP = CONTROL_GAP_PT
/** Two banners in a list, one under the other. */
export const BANNER_GAP = BANNER_GAP_PT
/** Two sections, such as two groups or two PRs. A rule between them sits halfway. */
export const SECTION_GAP = SECTION_GAP_PT
/** The panel's padding on every side. */
export const EDGE = EDGE_PT
/** A chevron to the words before it, one tab to the next, and a tree's arm to the mark it points at. */
export const SMALL_GAP = SPACE_UNIT
/** The space a fill keeps above and below the text of a session's label. */
export const LINK_PAD = SMALL_GAP
/** A field's side padding, and a row's title to its age. */
export const INSET = 3 * SPACE_UNIT
export const BUTTON_PAD_X = BUTTON_PAD_X_PT
/** A pill button's label, in from the button's edge: its border and its side padding. */
export const BUTTON_LABEL_X = BUTTON_BORDER_PT + BUTTON_PAD_X
/** A text button's side padding, which its left margin takes back so its label sits where the text would. */
export const TEXT_PILL_PAD_X = TEXT_PILL_PAD_X_PT
/** How far a row's fill sits in from the panel's edges. */
export const FILL_INSET = FILL_INSET_PT
/** The corner of every hover and press fill. */
export const FILL_RADIUS = FILL_RADIUS_PT
/** The space under the list's last block, around an empty tab's words, the list's bottom fade and a labelled rule's shortest line. */
export const END_SPACE = SCROLL_FADE_PT.bottom

/**
 * Marks hang in a column at the edge, and text after a mark starts at `TEXT_X`. A nested item's mark column starts
 * where its parent's text does, or closer in a narrow pane (`statusStep`).
 */
export const MARK_W = MARK_PT
export const TEXT_X = EDGE + MARK_W

/** How far each depth of Status rows steps in, in a pane `paneWidth` wide at zoom 1. */
export const statusStep = (paneWidth: number): number => indentStep(paneWidth, STATUS_INDENT_PT)

/** Where a Status line's buttons start, from its mark's column: less than its text as the step shrinks. */
export const nestedButtonsX = (step: number) => MARK_W - actionsOutdent(step, STATUS_INDENT_PT)

/**
 * Under this pane width, a PR's number moves from the end of its title line to the start of its status line, and a
 * session group's heading cuts its name to keep its buttons on its line.
 */
const NARROW_PANE = 280

/** A button's and a tab's height, and the corner of a box such as a banner or the goal's input. */
export const BUTTON_H = 7 * SPACE_UNIT
/** A pill's label, down from its border, so one line of it fills `BUTTON_H` and each wrapped line adds a line's height. */
export const BUTTON_PAD_Y = (BUTTON_H - LINE_HEIGHT) / 2 - BUTTON_BORDER_PT
export const BOX_RADIUS = 10
/** Help's keys and marks sit one nesting step under their section titles, as a nested Status item's marks do. */
export const HELP_INDENT = MARK_W
/** The widest key Help draws, "← →", is about 28 px wide, and 4 px more leave room for a font that draws it wider. */
const HELP_KEY_W = 32
/** The width of Help's left column, which holds a key or a mark, so every line's words start at one x: the widest key and `CONTROL_GAP`. */
export const HELP_COLUMN = HELP_KEY_W + CONTROL_GAP
/** The key of the measured width of Help line `id`'s widest word, on one line. */
export const helpWordKey = (id: string): string => `help word ${id}`
/** The Help control's circle, about the size of the Codex tab's and the desktop pane's. */
export const HELP_ICON = 14
/** The question mark inside the Help control's circle. */
export const HELP_ICON_TEXT = 10

/** What a paint needs besides the blocks: the theme, the look's handlers, each row's move, and the open field. */
export type Paint = {
  t: Theme
  /** The theme's code font. */
  mono: string
  /** `isAll` is set while Option is held, which folds or opens every fold of the tab when the button is a fold. */
  press: (b: Button, cx: Context, isAll?: boolean) => void
  /** Whether `e` acts. `turns` is the row or fold it opens or shuts in place, or null for any other press. */
  takesClick: (e: ClickEvent, turns: string | null) => boolean
  /** Gives the keys where a click on the list does: to an open field, else to the look. */
  takeKeys: (cx: Context) => void
  /** Opens row `id`, or folds it when it is open. With `isAll`, every row of the tab goes the way `isOpen` says it would. */
  turnRow: (id: string, by: { isOpen: boolean; isAll: boolean }, cx: Context) => void
  pick: (tab: ShownTab, cx: Context) => void
  /** Opens the page of session `key`, from block `line`. */
  open: (key: SessionKey, cx: Context, line?: string) => void
  /** Has the pane work out its page again. */
  redraw: (cx: Context) => void
  /** The pointer moved onto note or choice `id`, or off it. */
  overNote: (id: string, isOver: boolean, cx: Context) => void
  /** The session the person came back from, whose line is lit until their next move. */
  leftKey: SessionKey | null
  motion: ReadonlyMap<string, RowMotion>
  /**
   * Each block's height without its space, and each row's panel's, by `panelId`, from its last measure, and whether the
   * draw before this one took heights at once as its page formed.
   */
  heights: Sizes & {
    wasForming: boolean
    /** Whether the last finished draw brought no new size of a block, by id. */
    isSettled: (id: string) => boolean
    /** The blocks with a new size since the last `settle`, by id. */
    newlySized: ReadonlySet<string>
    /** Notes that the rows picked next were picked with every size reported so far. */
    settle: () => void
    /** Notes the ids of the blocks this draw leaves out of the list. */
    leaveOut: (ids: readonly string[]) => void
  }
  /**
   * Whether a block's box takes its height at once in this draw: in the first draw of a tab, the Help page or a session,
   * and after its height changed with its width.
   */
  isAtOnce: (key: string) => boolean
  /**
   * The size callback of an element this draw draws. It saves a measured size under `key`, and draws again when its
   * height changed, or with `isWidthDrawn` its width. It keeps the size while the element is drawn. `blockId` is the list
   * block the element is part of.
   */
  sizeReport: (
    key: string,
    isWidthDrawn?: boolean,
    blockId?: string,
  ) => (size: { width: number; height: number }, cx: Context) => void
  now: number
  /** The clock as Herdr draws, later than `now` on a page worked out before its draw. */
  drawnAt: () => number
  /** The rows whose title is tinted as new, by id, and the tab the look draws. */
  newRows: NewRows
  /** When the look first drew each closed row, which starts its title's tint. */
  closedSeen: ClosedSeen
  tab: ShownTab
  /** The time left each timed button draws, by its id. */
  timeLeft: ReadonlyMap<string, TimeLeft>
  input: (rowId: string, isInert?: boolean) => TextareaState | null
  /** Whether the pane is under `NARROW_PANE` wide. */
  isNarrow: boolean
  /** The list's height inside its padding, from its last measure, which an empty tab's block fills. Null until measured. */
  listRoom: number | null
  /** The width of a top-level row's text column, from the text's left edge to the pane's padding. */
  rowTextRoom: number
  /** How far from the pane's sides the list's text starts, and its ages, arrows and buttons end. */
  edge: number
  /** How far each depth of nesting steps in (`statusStep`). */
  step: number
  /** The width the tab row holds between the rows' fills' edges. */
  tabRowRoom: number
  /** The look's fades, held across draws so that gpui-kit gets no delay. */
  fades: HeldFades
  /** When each box that content waits for took the size it springs to. */
  boxes: BoxAims
  /** The inset each line wraps at while its left edge springs to a new inset. */
  insets: WrapsAt
  /** The leaving blocks whose space closes at once, since it is outside the window. */
  unseen: UnseenSpace
  /** The block the page shows as selected, which `rowMark` marks, or null. */
  selected: string | null
  /** The parts of the list this draw shows, or null for every block. */
  partsOf: ((items: readonly ListItem[]) => ListPart[]) | null
  /** Whether the last draw left block `id` out of the list, so its content has yet to show in its box. */
  wasLeftOut: (id: string) => boolean
}

/**
 * Whether the pane is narrow and the list's room, at zoom 1, from the pane's width and the list's height as the app
 * reported them, which its zoom has already scaled.
 */
export const paneFit = (reported: { paneWidth: number; listHeight: number | null }, zoom: number) => {
  const width = reported.paneWidth / zoom

  return {
    isNarrow: width < NARROW_PANE,
    listRoom: reported.listHeight === null ? null : Math.max(0, reported.listHeight / zoom - EDGE - END_SPACE),
    rowTextRoom: Math.max(0, width - MARK_W - 2 * EDGE),
    edge: EDGE,
    step: statusStep(width),
    tabRowRoom: Math.max(0, width - 2 * FILL_INSET),
  }
}

/** A size callback that keeps what `read` takes from a box's size as `view[key]`, and draws again when that changed. */
export const onSize =
  <V, K extends keyof V>(view: V, key: K, read: (size: { width: number; height: number }) => V[K]) =>
  (size: { width: number; height: number }, cx: { notify(): void }) => {
    const value = read(size)
    if (value === view[key]) return
    view[key] = value
    cx.notify()
  }
