import { DESKTOP_CHARS_PER_CELL } from './desktop-metrics'
import { cellWidth } from '../../core/domain/text'
import { fitTabs, tabName, type TabNaming } from '../../core/view/tabs'
import {
  DESKTOP_LINE_PT,
  LINE_PT,
  LIST_GAP_PT,
  QUIET_BUTTON_GAP_PT,
  ROW_PAD_PT,
  REPLY_FIELD_LINES,
  SECTION_GAP_PT,
  TEXT_PILL_PAD_X_PT,
} from '../../core/view/layout'
import { isReleaseSince } from '../mod/mod-store'
import { TAB_COUNT_GAP } from './tabs-client'

/** The terminal field's height between one row and `REPLY_FIELD_LINES`. */
const TERMINAL_FIELD_MIDDLE_ROWS = 3
/**
 * The fewest rows a desktop field draws. The Claude app's one-row Input keeps its 180 pt width whatever room its Box
 * gives, and a field of several rows in a column Box stretches to the column's width (app 18.35363.2).
 */
const DESKTOP_FIELD_MIN_ROWS = 2
/**
 * The Claude app's Input always draws its submit button beside the field, an empty one for an empty `submitLabel`:
 * 24 pt wide, 7 pt right of the field, whose focus ring reaches 2 pt past its border (app 18.35363.2, engine 2.1.335).
 */
export const DESKTOP_EMPTY_SUBMIT_PT = 24
export const DESKTOP_FIELD_BUTTON_GAP_PT = 7
export const DESKTOP_FIELD_RING_PT = 2
/**
 * How much narrower an Input's text runs than the field, in points: its padding on both sides. The text starts 11.5 pt
 * in from the field's left border on app 18.35363.2; the right side is taken to match.
 */
const DESKTOP_FIELD_TEXT_INSET_PT = 23

/**
 * The rows a text field needs to show `text` whole, from 1 up to `most`: each of its lines takes the rows `lineRows`
 * counts, and at least one.
 */
function fieldRows(text: string, lineRows: (line: string) => number, most: number): number {
  const rows = text.split('\n').reduce((n, line) => n + Math.max(1, lineRows(line)), 0)

  return Math.min(most, rows)
}

/**
 * The first Claude Code release that wraps a focused field of several rows inside a Box narrower than its pane.
 * Earlier ones wrap it at the pane's width and draw only its first row (anthropics/claude-code#106637).
 */
const FIELD_WRAPS_IN_BOX_SINCE = [2, 1, 337] as const

/**
 * The columns a terminal field's Box takes: its row's `textColumns`. Where the engine cannot wrap a field in a narrower
 * Box, they run on to `edgeColumns`, the pane's width.
 */
export const terminalFieldColumns = (release: string, textColumns: number, edgeColumns: number) =>
  isReleaseSince(release, FIELD_WRAPS_IN_BOX_SINCE) ? textColumns : edgeColumns

/** The cells the engine leaves between a field's text and the hint beside it (Claude Code 2.1.337 and 2.1.358). */
const FIELD_HINT_GAP = 2
/** The fewest columns the engine leaves the text beside the hint's long form. With less room it draws the short form. */
const FIELD_LONG_HINT_TEXT_MIN = 20

/**
 * The rows a terminal field takes for `text`, beside the hint the engine draws for submit label `label`: 1 while it
 * fits one row of `textColumns` beside `⏎ label`, then `TERMINAL_FIELD_MIDDLE_ROWS`, then `REPLY_FIELD_LINES`. A
 * field of several rows wraps at its Box's `boxColumns` less the hint. A line that fills that room may wrap too, so its
 * lines count in one column less.
 */
export function terminalFieldRows(
  text: string,
  label: string,
  { textColumns, boxColumns }: { textColumns: number; boxColumns: number },
  lineRows: (line: string, columns: number) => number,
): number {
  const shortHint = cellWidth(`⏎ ${label}`) + FIELD_HINT_GAP
  const longHint = cellWidth(`⏎ ${label} · \\⏎ new line`) + FIELD_HINT_GAP
  const besideSubmit = Math.max(1, textColumns - shortHint)
  if (fieldRows(text, line => lineRows(line, besideSubmit), 2) === 1) return 1
  const hint = boxColumns - longHint >= FIELD_LONG_HINT_TEXT_MIN ? longHint : shortHint
  const besideHint = Math.max(1, boxColumns - hint - 1)
  const rows = fieldRows(text, line => lineRows(line, besideHint), REPLY_FIELD_LINES)

  return rows <= TERMINAL_FIELD_MIDDLE_ROWS ? TERMINAL_FIELD_MIDDLE_ROWS : REPLY_FIELD_LINES
}
/**
 * The rows a desktop field `fieldPt` wide takes for `text`: the rows its lines wrap to, from
 * `DESKTOP_FIELD_MIN_ROWS` up to `REPLY_FIELD_LINES`.
 */
export function desktopFieldRows(
  text: string,
  fieldPt: number,
  lineRows: (line: string, pt: number) => number,
): number {
  const rows = fieldRows(text, line => lineRows(line, fieldPt - DESKTOP_FIELD_TEXT_INSET_PT), REPLY_FIELD_LINES)

  return Math.max(DESKTOP_FIELD_MIN_ROWS, rows)
}
export const DESKTOP_WIDE_AT = 50
export const DESKTOP_TAB_PAD = '\u00a0'.repeat(3)
export { DESKTOP_LINE_PT }
/**
 * A row of the desktop pane's scroll, the unit of its `scroll.offset` and `bodyRows`: one line of text, in points,
 * measured on app 4.4212.0 with engine 2.1.309.
 */
export const DESKTOP_ROW_PT = 20
/**
 * How far the desktop pane's `scroll.offset` may be from where its page sits, in rows. It reports whole rows, as 19 at
 * the end of a page 47.85 rows tall, scrolled 18.85 (app 4.4212.0, engine 2.1.309). That is one sample, and a height
 * rounded up can put the offset nearly a row off at the end of a page.
 */
export const DESKTOP_OFFSET_ROUNDING = 1
/** A native Button's height on desktop, in points, as measured in the pane for the desktop Undo. */
export const DESKTOP_BUTTON_PT = 23
/**
 * An open question's answer Button's height on desktop, in points: the theme's control height, the same for a primary
 * and a default Button. Measured on app 5.11492.5 with engine 2.1.325.
 */
export const DESKTOP_ANSWER_BUTTON_PT = 28
/** The corner of a native answer Button on desktop, in points. Measured in the inbox-ui VM's Claude app on 2026-12-31. */
export const DESKTOP_ANSWER_CORNER_PT = 8
/** How far an answer Button's label starts in from its edge, as cells: its border and medium side padding. Measured as above. */
export const DESKTOP_ANSWER_LABEL_CELLS = 1.35
/**
 * One column of `bodyColumns` in the Claude app pane, in points, measured on app 3.6556.2 with engine 2.1.308. The
 * engine reports the pane in columns only, so this cannot be measured at run time.
 * Remeasure it with the steps in docs/reference/claude-desktop-app/what-desktop-draws-layout.md.
 */
export const DESKTOP_CELL_PT = 8.8
/** The side padding of a native Button on desktop, about 6 pt in the pane's captures, as cells. */
export const DESKTOP_BUTTON_PAD_CELLS = 0.7
/** The gap between two follow-ups' labels, `Reply` included: `QUIET_BUTTON_GAP_PT` in cells. */
export const DESKTOP_LINK_GAP_CELLS = QUIET_BUTTON_GAP_PT / DESKTOP_CELL_PT
/** How far a text control's fill reaches past its label on each side: `TEXT_PILL_PAD_X_PT` in cells. */
export const DESKTOP_PILL_PAD_CELLS = TEXT_PILL_PAD_X_PT / DESKTOP_CELL_PT
/** Cells a line of links keeps free past their estimated widths when it decides where to wrap. */
export const DESKTOP_LINK_SLACK_CELLS = 0.5
/**
 * A Box in the hooks tree counts padding in half lines, so it pads twice this.
 */
export const DESKTOP_ROW_PAD = ROW_PAD_PT / DESKTOP_LINE_PT
export const TREE_LINE_AT = 2
export const ROW_COLUMNS = {
  tree: { lead: TREE_LINE_AT + 3, handleAt: TREE_LINE_AT + 3, textAt: TREE_LINE_AT + 6 },
  desktop: { lead: 1, handleAt: 1, textAt: 3 },
} as const
export const DESKTOP_MARK_CELLS = 1
/** A desktop tree line's thickness. Desktop draws it as a filled Box, since it has no per-side borders. */
export const DESKTOP_HAIR_PT = 1
/** `DESKTOP_HAIR_PT`, across in cells and down in lines. */
export const DESKTOP_HAIR_CELLS = DESKTOP_HAIR_PT / DESKTOP_CELL_PT
export const DESKTOP_HAIR_LINES = DESKTOP_HAIR_PT / DESKTOP_LINE_PT
/** The transparent border of a desktop row frame, which adds to the space around the frame. */
export const DESKTOP_FRAME_BORDER_PT = 1
export const DESKTOP_FRAME_BORDER_LINES = DESKTOP_FRAME_BORDER_PT / DESKTOP_LINE_PT
/** `DESKTOP_FRAME_BORDER_PT` in cells. */
export const DESKTOP_FRAME_BORDER_CELLS = DESKTOP_FRAME_BORDER_PT / DESKTOP_CELL_PT
/** A desktop frame's padding `padY` and its border on one side, as written: where its first line starts. */
export const desktopFrameEdge = (padY: number) => padY + 2 * DESKTOP_FRAME_BORDER_LINES
/**
 * Where the Status tab's tree line runs on desktop, in cells from a row's mark column: under the middle of a subject's
 * mark, which the Claude app 3.6556 draws 6.4 pt into the column, where a cell is 8.8 pt.
 */
export const DESKTOP_TREE_AT = 0.73
/** The room the tree's arm leaves before a child's mark on desktop, in cells. */
export const DESKTOP_ARM_GAP = 0.4
/** `pt` points of padding on desktop, as written on a Box, which draws half of what it is given. */
export const desktopPad = (pt: number) => (2 * pt) / DESKTOP_LINE_PT
/** A Status row frame's padding above and below on desktop, from `statusRowPads`. */
export const desktopPads = (p: { above: number; below: number }) => ({
  padY: desktopPad(p.above),
  padBelow: desktopPad(p.below),
})
/**
 * The margin on each side of the hairline between two desktop sections, as written: half of `SECTION_GAP_PT`, less half
 * the hairline and the border of the frame on that side, so the frames' content sits `SECTION_GAP_PT` apart.
 */
export const DESKTOP_SECTION_SPACE = desktopPad((SECTION_GAP_PT - DESKTOP_HAIR_PT) / 2 - DESKTOP_FRAME_BORDER_PT)
/** The blank lines between sections in the terminal, in every tab: `SECTION_GAP_PT` in whole lines. */
export const TERMINAL_SECTION_GAP = Math.round(SECTION_GAP_PT / LINE_PT)
/** A one-line Status row frame's padding on desktop: half of `LIST_GAP_PT` drawn above and below. */
export const STATUS_PAD_Y = desktopPad(LIST_GAP_PT / 2)
/** How far a row frame's transparent border insets its content on each side, in points, measured on app 3.6556.2. */
export const FRAME_INSET_PT = 17.6
export const DESKTOP_SIDE_CELLS = 5
export const TERMINAL_SIDE_CELLS = 5
export const SELECTED_GAP_PT = 3
export const TAB_PAD = '  '
/** The docked terminal tabs' padding inside each tab, gap between tabs and right margin, from roomiest to tightest. */
export const FRAMED_TAB_LAYOUTS = [
  { pad: TAB_PAD, gap: 1, right: 1 },
  { pad: ' ', gap: 1, right: 1 },
  { pad: ' ', gap: 0, right: 1 },
  { pad: ' ', gap: 0, right: 0 },
  { pad: '', gap: 1, right: 0 },
]
/** The rows the inline terminal pane's tabs take while they fit on one. */
export const INLINE_TAB_ROWS = 1
/** The rows the docked terminal pane's tabs take while they fit on one line. */
export const DOCKED_TAB_ROWS = 3
/** The inline tab row's gaps between tabs, from roomiest to tightest. */
export const INLINE_TAB_GAPS = [3, 2, 1]
export const INLINE_RAIL_AT = 80
/** The first Claude Code release whose terminal pane can scroll one Box and keep what is above it in place. */
const SCROLL_BOX_SINCE = [2, 1, 337] as const
/** Whether the terminal pane's tabs stay in place while the list under them scrolls. */
export const hasFixedTabs = (release: string) => isReleaseSince(release, SCROLL_BOX_SINCE)
/** Makes a Box scroll. Claude Code's types name `overflowY` from 2.1.337, so a Box takes it as a spread. */
export const SCROLL_BOX = { overflowY: 'scroll' } as const
/** The row Claude Code draws under a scrolling Box to count the rows out of view, while there are any. */
export const REST_COUNT_ROWS = 1
export const RAIL_GUTTER = 2

export function desktopTabSizes(
  tabs: { label: string; symbol: string; badge: string | null; isShown: boolean; isAlwaysFramed?: boolean }[],
  columns: number,
): { widths: number[]; gap: number; isEachFramed: boolean; naming: TabNaming } {
  const steps = [
    { padding: 1, gap: 1, isEachFramed: true },
    { padding: 0, gap: 1, isEachFramed: true },
    { padding: 0, gap: 0, isEachFramed: true },
    { padding: 0, gap: 1, isEachFramed: false },
  ]
  const widthsOf = (naming: TabNaming, { padding, isEachFramed }: (typeof steps)[number]) =>
    tabs.map(t => {
      const name = tabName(t, naming)
      const text = t.badge === null ? name : `${name}${TAB_COUNT_GAP}${t.badge}`
      const isFramed = isEachFramed || t.isShown || t.isAlwaysFramed === true
      // A tab's rounded frame insets its label FRAME_INSET_PT on each side, so its width adds those columns,
      // rounded up, to what the label needs. Narrower, the label wraps inside the tab.
      return (
        Math.ceil(cellWidth(text) / DESKTOP_CHARS_PER_CELL) +
        (isFramed ? Math.ceil((2 * FRAME_INSET_PT) / DESKTOP_CELL_PT) : 0) +
        padding
      )
    })
  const { naming, layout } = fitTabs(steps, (naming, step) => {
    const widths = widthsOf(naming, step)

    return widths.reduce((sum, w) => sum + w, 0) + step.gap * (widths.length - 1) <= columns
  })

  return { widths: widthsOf(naming, layout), gap: layout.gap, isEachFramed: layout.isEachFramed, naming }
}
