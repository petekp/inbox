/**
 * The spacing scale every look draws from, in points. The Codex tab's CSS pixels are points on macOS. The desktop pane
 * converts a step to its 20-point lines (`DESKTOP_LINE_PT`), and the terminal and omp to whole rows, as `docs/looks/differences-spacing.md`
 * says. Each step is a whole number of `SPACE_UNIT`, except `TEXT_PILL_PAD_X_PT`, `QUIET_BUTTON_GAP_PT`, `FILL_RADIUS_PT`, `LINE_LEADING_PT`, and a card's line, corner and age (`CARD_BORDER_PT`, `CARD_RADIUS_PT`, `TEXT_END_BEARING_PT`), and the gaps rise in this order, so space shows what belongs
 * together: `INSIDE_GAP_PT`, `LIST_GAP_PT`, `CHILD_GAP_PT`, `ITEM_GAP_PT`, `SECTION_GAP_PT`.
 */
export const SPACE_UNIT = 4

/** The line height of the Herdr panel's and the Codex tab's 13-point text. */
export const LINE_PT = 5 * SPACE_UNIT

/**
 * The height of one line of the desktop pane's text, in points, measured on Claude app 7.37095.0 with Claude Code
 * 2.1.331. A Box draws half of it for each unit of padding or margin it is given.
 */
export const DESKTOP_LINE_PT = 20

/** Between the lines of one item, such as a title and a question's context. */
export const INSIDE_GAP_PT = 0

/** Between two one-line items of a list. */
export const LIST_GAP_PT = SPACE_UNIT

/** Between two items when either has more than one line. */
export const ITEM_GAP_PT = 3 * SPACE_UNIT

/**
 * Between two items nested under one parent, when either has more than one line. Less than `ITEM_GAP_PT`, so a
 * parent's children read as one group under it.
 */
export const CHILD_GAP_PT = 2 * SPACE_UNIT

/** A heading to its first item. Less than `ITEM_GAP_PT`, so the heading reads as part of what it heads. */
export const HEAD_GAP_PT = 2 * SPACE_UNIT

/**
 * A list's rows to its section's title above them: from the title's line to the first row's box, so a selected row's
 * highlight never meets the title. With the row's `ROW_PAD_PT`, the title sits 10 pt from the row's text, closer than
 * two rows' text sit (`ITEM_GAP_PT`), so it reads as part of the list. Content under a title that has no box, such as an
 * empty group's line, sits where a row's text would.
 */
export const LIST_MARGIN_PT = SPACE_UNIT

/** Text to the buttons under it, and one button to the next. */
export const CONTROL_GAP_PT = 2 * SPACE_UNIT

/**
 * How far past its own edge a button or a reply field of an open row keeps a click from folding the row: half the gap
 * between two buttons, so their reaches meet and a near miss between them does nothing.
 */
export const CONTROL_REACH_PT = CONTROL_GAP_PT / 2

/** The same above and below an answer: half of `ITEM_GAP_PT`, the gap between two stacked answers. */
export const ANSWER_REACH_PT = ITEM_GAP_PT / 2

/** The side padding inside a pill button, from its border to its label. */
export const BUTTON_PAD_X_PT = 3 * SPACE_UNIT

/** A pill button's border. With `BUTTON_PAD_X_PT`, how far its label sits in from its edge. */
export const BUTTON_BORDER_PT = 1

/**
 * How far the fill of a control drawn as text alone, such as a text button, a fold or an open row's title, reaches past
 * its label on each side. The control takes the same back as a negative margin, so its label sits where the text
 * would, and its hit area is the fill. A ghost button keeps a pill button's border, so this is that border and one
 * `SPACE_UNIT` of padding.
 */
export const TEXT_PILL_PAD_X_PT = SPACE_UNIT + BUTTON_BORDER_PT

/**
 * How far a list row's fill sits in from the panel's edges. A row's hover, its press and an open row's own fill are one
 * rounded box this far in, and the row's padding takes it back, so its text sits where it would. A click in the strip
 * outside the box misses the row, as it misses every other fill.
 */
export const FILL_INSET_PT = 2 * SPACE_UNIT

/**
 * From the edge of a fill on `FILL_INSET_PT` to the text in it, so the text sits `EDGE_PT` from the panel's edges, as text
 * with no fill does. In the Herdr look, a text control whose fill starts or ends there takes this in place of
 * `TEXT_PILL_PAD_X_PT`.
 */
export const FILL_PAD_X_PT = 2 * SPACE_UNIT

/**
 * The corner of every hover and press fill: a row's, a text button's, a fold's, a tab's, an open row's title. On All in
 * the Herdr look, a row's or header's fill takes the corner of a card's frame.
 */
export const FILL_RADIUS_PT = 1.5 * SPACE_UNIT

/**
 * Between one text-only button's label and the next's: `CONTROL_GAP_PT` between the buttons' fills, plus each side's
 * `TEXT_PILL_PAD_X_PT`.
 */
export const QUIET_BUTTON_GAP_PT = CONTROL_GAP_PT + 2 * TEXT_PILL_PAD_X_PT

/** Between two groups or sections. A rule between them sits halfway. */
export const SECTION_GAP_PT = 6 * SPACE_UNIT

/** The space between the panel's edges and its content. */
export const EDGE_PT = 4 * SPACE_UNIT

/** The widest an empty tab's text and controls draw, centred. The terminal and omp draw it in their own columns. */
export const EMPTY_STATE_MAX_WIDTH_PT = 90 * SPACE_UNIT

/** The width of the column marks hang in. Text after a mark starts at `EDGE_PT + MARK_PT`. */
export const MARK_PT = 6 * SPACE_UNIT

/**
 * How far into the mark column an open task's checkbox, the widest row icon, starts in the looks that center their icons
 * there. A section's title starts at the same place.
 */
export const CENTERED_MARK_LEFT_PT = SPACE_UNIT / 2

/**
 * The narrowest a Status row's text gets, about a long word's width, before the indent steps shrink. A one-line
 * coordinator on All shows what it does only in at least this much space, and Go there goes under a sentence it would
 * leave less.
 */
export const MIN_TEXT_COLUMN_PT = 20 * SPACE_UNIT

/** The smallest indent step, which still sets a child's mark to the right of its parent's. */
export const MIN_STEP_PT = 3 * SPACE_UNIT

/** The arrow icon before a line that shows what the person sent, a square centred on the line's height. */
export const RESPONSE_ICON_PT = 3 * SPACE_UNIT

/** The space after that arrow. The line's wrapped text lines up after both. */
export const RESPONSE_GAP_PT = 1.5 * SPACE_UNIT

/** The room the arrow and its space take before the words. */
export const RESPONSE_LEAD_PT = RESPONSE_ICON_PT + RESPONSE_GAP_PT

/** The deepest a Status row steps in: a child of a subject under a milestone. */
export const STATUS_DEEPEST_DEPTH = 2

/** What sets a nested list's indent step, in one unit: its side edges, its mark column, the step's floor, the text its deepest row keeps, and that row's depth. */
export type IndentSizes = { edge: number; mark: number; minStep: number; minText: number; deepest: number }

export const STATUS_INDENT_PT: IndentSizes = {
  edge: EDGE_PT,
  mark: MARK_PT,
  minStep: MIN_STEP_PT,
  minText: MIN_TEXT_COLUMN_PT,
  deepest: STATUS_DEEPEST_DEPTH,
}

/**
 * How far each depth of a nested list `width` wide steps in: the mark column's width, or less in a list too narrow for
 * its deepest row to keep `minText` of text, down to `minStep`. `inset` is how much further in the deepest row's mark
 * sits than its depth's steps. Every step shrinks alike, so the tree keeps its shape, and the step changes with the
 * width without a jump.
 */
export function indentStep(width: number, s: IndentSizes, inset = 0): number {
  const room = (width - 2 * s.edge - s.mark - inset - s.minText) / s.deepest

  return Math.min(s.mark, Math.max(s.minStep, room))
}

/** How much further in a Status page's rows sit in the point looks: a mark's width under a met goal, whose milestones start at its text. */
export const statusRowsInsetPt = (isGoalMet: boolean): number => (isGoalMet ? MARK_PT : 0)

/** How a point look nests its Status rows: each depth's step, and how much further in its milestones sit. */
export type PointNesting = { step: number; inset: number }

/**
 * How a point look nests Status rows in a list `width` wide, so the deepest row keeps `minText` of text as long as it
 * can. The step shrinks first (`indentStep`). At `minStep`, a met goal's milestones, which start a mark further in, step
 * in less too, down to one step, as the terminal steps them in.
 */
export function pointNesting(width: number, s: IndentSizes, isGoalMet: boolean): PointNesting {
  const metInset = statusRowsInsetPt(isGoalMet)
  const step = indentStep(width, s, metInset)
  if (step > s.minStep) return { step, inset: metInset }
  const roomPastText = width - 2 * s.edge - s.mark - s.deepest * step - s.minText

  return { step, inset: isGoalMet ? Math.min(metInset, Math.max(step, roomPastText)) : 0 }
}

/** The fewest cells a Status row's text keeps in the terminal and omp, about a long word's width, before rows step in less. */
export const MIN_TEXT_COLUMN_CELLS = 10

/** The terminal and omp's indent steps, in cells: the full step, its arm and a space, and the narrow step, its arm alone. */
export const STATUS_STEP_CELLS = { full: 3, narrow: 2 } as const

/** Where a whole-cell look draws its deepest Status row's mark, in cells past the list's mark column, at each `step`. */
export type DeepestMarkAt = (step: number) => number

/** The terminal's deepest row: `STATUS_DEEPEST_DEPTH` steps in, and one step more under a met goal, whose milestones start at its text. */
export const terminalDeepestAt =
  (isGoalMet: boolean): DeepestMarkAt =>
  step =>
    step * (STATUS_DEEPEST_DEPTH + (isGoalMet ? 1 : 0))

/**
 * The step the terminal and omp nest Status rows by in `columns` cells, counted from the list's mark column to the last cell its
 * text may take, after marks `markCells` wide, with the deepest row's mark at `deepestAt`. They lay out in whole cells,
 * so the step drops from full to narrow when the deepest row would keep less than `minText` cells of text.
 */
export function cellStep(
  columns: number,
  markCells: number,
  deepestAt: DeepestMarkAt,
  minText: number = MIN_TEXT_COLUMN_CELLS,
): number {
  const textAtFull = columns - markCells - deepestAt(STATUS_STEP_CELLS.full)

  return textAtFull >= minText ? STATUS_STEP_CELLS.full : STATUS_STEP_CELLS.narrow
}

/**
 * How far a row's buttons start left of its text: none at the full step, and the mark column's width at `minStep`, in
 * proportion between, so the buttons slide with the step. A button's label then has the mark column too at the
 * narrowest, so it breaks only at its spaces.
 */
export function actionsOutdent(step: number, s: IndentSizes): number {
  return (s.mark * (s.mark - step)) / (s.mark - s.minStep)
}

/**
 * The text an open row's button labels and notes keep before its step shrinks, in points, and in cells for the terminal
 * and omp: a short answer with its "(recommended)" on one line.
 */
export const OPEN_MIN_TEXT_PT = 38 * SPACE_UNIT
export const OPEN_MIN_TEXT_CELLS = 22

/** How far right of its title an open row's trunk runs, at the full step. */
export const OPEN_TRUNK_X_PT = 1.5 * SPACE_UNIT

/** From the last line of text over an open row's answers down to the trunk that starts under it. */
export const OPEN_TRUNK_TOP_PT = 3

/** From the end of an arm to the answer it points at. */
export const OPEN_ARM_GAP_PT = SPACE_UNIT

/**
 * Where an open row's parts sit in the point looks, from its title's left edge: `step`, where the parts `isSteppedIn`
 * names start, `trunk`, where the line to its answers runs, and `armEnd`, where that line's arms stop.
 */
export type OpenRowColumns = { step: number; trunk: number; armEnd: number }

/**
 * An open row's columns, with `textRoom` for its title's text. The step is the Status page's, and shrinks by the same
 * rule where a button's label, and the note under it, would keep less than `OPEN_MIN_TEXT_PT`.
 */
export function openRowColumns(textRoom: number): OpenRowColumns {
  const sizes = { ...STATUS_INDENT_PT, minText: OPEN_MIN_TEXT_PT, deepest: 1 }
  const step = indentStep(textRoom + 2 * EDGE_PT + MARK_PT, sizes, BUTTON_BORDER_PT + BUTTON_PAD_X_PT)

  return { step, trunk: Math.round((step * OPEN_TRUNK_X_PT) / MARK_PT), armEnd: step - OPEN_ARM_GAP_PT }
}

/**
 * How far the terminal and omp step an open row's parts in, in cells, with `textColumns` for its title's text and notes
 * `noteInset` cells in from their answers. The step is a trunk, its arm and a space, or in a narrow row no space.
 */
export const openRowCells = (textColumns: number, noteInset: number): number =>
  cellStep(textColumns, noteInset, step => step, OPEN_MIN_TEXT_CELLS)

/**
 * How far the path's line stops from the middle of a milestone's mark, above it and below it. Each stretch between two
 * milestones then leaves the same gap at both marks, and is as long as the milestones are far apart.
 */
export const PATH_MARK_CLEAR_PT = 2 * SPACE_UNIT

/**
 * The padding above and below a row's text, closed or open: half of `ITEM_GAP_PT`. A row's padding counts toward the
 * gap beside it, so rows sit `ITEM_GAP_PT` apart and their boxes meet. A closed one-line row is then
 * `LINE_PT + 2 * ROW_PAD_PT` (32 pt) tall to click, and no space between two rows belongs to neither.
 */
export const ROW_PAD_PT = ITEM_GAP_PT / 2

/**
 * About the empty space a line of text holds above its capitals. A pill or field that ends an open row takes this much
 * under it, past the row's padding, so it sits as far from the fill's edge as the letters of the first line do.
 */
export const LINE_LEADING_PT = 5

/** The line of a card's frame. The fills in the card reach it on both sides. */
export const CARD_BORDER_PT = 1

/** The corner of a card's frame. A fill inside its line takes `CARD_BORDER_PT` less. */
export const CARD_RADIUS_PT = 2.5 * SPACE_UNIT

/** From a card's frame to its text on the left, to its ages and arrows on the right, and to a button at its bottom. */
export const CARD_PAD_X_PT = 3 * SPACE_UNIT

/**
 * The padding above and below a card's first row, what its session does now. Its line holds about a `SPACE_UNIT` above
 * its capitals, so the letters sit `CARD_PAD_X_PT` under the frame.
 */
export const CARD_PAD_TOP_PT = CARD_PAD_X_PT - SPACE_UNIT

/**
 * The space the font leaves after the letter that ends an age or "Go there". Both take it back on All, so their ink ends
 * level with the arrows.
 */
export const TEXT_END_BEARING_PT = 1.5

/** From a card to the fill of the next session's name, over twice the space from that fill to its own card (`HEAD_GAP_PT`). */
export const CARD_GAP_PT = 5 * SPACE_UNIT

/** The side padding of the fill around a session's name on All, and the space from the name to its ›. */
export const NAME_PAD_X_PT = 2 * SPACE_UNIT

/**
 * Above a coordinator inside another one's card. Those with nothing for the person take one line each, with no space
 * between them.
 */
export const CARD_COORDINATOR_GAP_PT = 2 * SPACE_UNIT

/** Between the name of a coordinator that takes one line and what it does now. */
export const NAME_TO_SENTENCE_PT = 2.5 * SPACE_UNIT

/** The padding above and below a banner's text. */
export const BANNER_PAD_Y_PT = CONTROL_GAP_PT

/** The space between two banners. */
export const BANNER_GAP_PT = CONTROL_GAP_PT

/** The most lines a reply field grows to as its text wraps or takes new lines. Past that its text scrolls. */
export const REPLY_FIELD_LINES = 6

/**
 * The widest a text field and the row of buttons under it draw, about 80 characters of 13-point text. A narrower panel
 * gives them its whole width. omp draws it in its own columns.
 */
export const TEXT_FIELD_MAX_WIDTH_PT = 140 * SPACE_UNIT
