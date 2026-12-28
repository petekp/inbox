import { GOAL_FIELD, GOAL_KEYS_ID, goalKeyPlan, goalSubmitLabel, type StatusKey } from '../../core/view/status-keys'
import { isGoalBarShown, SEGMENT_GAP_CELLS, SEGMENT_LINES, segmentCells } from '../../core/view/goal-bar'
import type { GoalBar, GoalEdit, GoalSegment } from '../../core/view/goal-bar'
import { GOAL_HEADING, goalNotes, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { STATUS_TEXT_LINES, WAS_PREFIX } from '../../core/view/status-page'
import type { StatusPage } from '../../core/view/status-page'
import { feedbackPaint, paintMark } from './panel-draw'
import type { Draw } from './panel-draw'
import type { Entry } from './panel-lines'
import { PAGE_MARK_AT, PAGE_TEXT_AT, pageButtonLines, pageRuleCells } from './panel-page'
import { fieldKeysLine, fieldTextLines, indented, visibleLength } from './panel-text'
import { ROW_COPY } from '../../core/view/rows'
import { cellWidth } from '../../core/domain/text'

const goalEntry = (id: string | null, draw: (d: Draw, isSelected: boolean) => string[]): Entry => ({
  kind: 'page',
  id,
  seen: [],
  draw,
})

/**
 * The goal's section, first on every page that is not empty: its heading row with the goal's buttons at the right edge,
 * then the goal's text or the line that says no goal is set, its progress bar and its Prev line. While the person types
 * a goal, the field takes the text's place, and the buttons leave.
 */
export function goalEntries(page: StatusPage, bar: GoalBar | null, edit: GoalEdit): Entry[] {
  const keysOf = edit === 'typing' ? null : page

  return [
    goalEntry(keysOf && GOAL_KEYS_ID, (d, isSelected) => headingLines(page, keysOf, d, isSelected)),
    goalEntry(null, d => titleLines(page, bar, edit, d)),
  ]
}

/** Under the empty state: Set a goal, or the field it opened. */
export function setGoal(under: { keys: StatusKey[]; isFieldOpen: boolean }): Entry[] {
  if (under.isFieldOpen) return [goalEntry(null, d => fieldLines(d, PAGE_MARK_AT))]
  const target = { id: GOAL_KEYS_ID, keys: under.keys }

  return under.keys.length === 0
    ? []
    : [goalEntry(GOAL_KEYS_ID, (d, isSelected) => pageButtonLines(target, d, isSelected, PAGE_MARK_AT))]
}

/** The goal's lines under its heading. A marked goal's lines start at the text column, under its title. */
function titleLines(page: StatusPage, goalBar: GoalBar | null, edit: GoalEdit, d: Draw): string[] {
  const { width, style: s } = d
  const g = page.goal
  const textAt = g?.mark ? PAGE_TEXT_AT : PAGE_MARK_AT
  const at = (text: string, paint: (t: string) => string, lines = STATUS_TEXT_LINES) =>
    indented(text, textAt, width, lines, paint)
  const text = edit === 'typing' ? fieldLines(d, textAt) : at(g ? g.text : NO_GOAL_TEXT, g ? s.bold : s.dim, Infinity)
  const bar = goalBar && isGoalBarShown(edit) ? [barLine(goalBar, textAt, d)] : []
  const was = goalNotes(g).flatMap(n => (n.kind === 'was' ? at(`${WAS_PREFIX}${n.text}`, s.dim) : []))

  return [...text, ...bar, ...was]
}

/**
 * The goal's text field at column `at`, with the draft in it and the cursor after it, under its placeholder and over
 * its keys.
 */
function fieldLines(d: Draw, at: number): string[] {
  const { ui, width, screen, style: s } = d
  const text = ui.drafts[GOAL_KEYS_ID]?.text ?? ''
  const submit = goalSubmitLabel(screen.view.statusPage)

  return [
    ' '.repeat(at) + s.dim(`${GOAL_FIELD.placeholder}:`),
    ...fieldTextLines(text, at, width, s),
    fieldKeysLine({ leave: ROW_COPY.cancel, submit }, at, width, s),
  ]
}

/**
 * The goal's heading row: its mark, if any, in the mark column, its title, a rule, then the goal's buttons at the right
 * edge. A marked title takes its mark's tone. When the buttons do not fit beside the title with a short rule, the rule
 * runs to the edge and the buttons wrap under it, still at the right.
 */
function headingLines(page: StatusPage, keysOf: StatusPage | null, d: Draw, isSelected: boolean): string[] {
  const { width, now, style: s } = d
  const keys = keysOf
    ? pageButtonLines({ id: GOAL_KEYS_ID, keys: goalKeyPlan(keysOf) }, d, isSelected, 1, s.dim('·'))
    : []
  const right = width - 1
  const mark = page.goal?.mark ?? null
  const title = page.goal?.label ?? GOAL_HEADING
  const at = mark === null ? PAGE_MARK_AT : PAGE_TEXT_AT
  const lead =
    mark === null ? ' '.repeat(at) : `${' '.repeat(PAGE_MARK_AT)}${paintMark({ ...mark, isRunning: false }, now, s)} `
  const labelPaint = mark === null ? s.dim : feedbackPaint(mark.tone, s)
  const ruled = (cells: number) => `${lead}${labelPaint(title)}${s.dim(` ${'─'.repeat(cells)}`)}`
  const label = `${title} `
  const keysCells = keys.length === 1 ? visibleLength(keys[0]!) : Infinity
  const rule = right - at - cellWidth(label) - keysCells
  if (keys.length === 0 || rule < 4) {
    const atRight = (l: string) => ' '.repeat(Math.max(0, right - visibleLength(l))) + l

    return [ruled(Math.max(4, pageRuleCells(width, at) - cellWidth(label))), ...keys.map(atRight)]
  }

  return [`${ruled(rule)}${keys[0]}`]
}

/** The goal's progress bar at column `at`, on the line under its text. */
function barLine(bar: GoalBar, at: number, { width, style: s }: Draw): string {
  const paint = (x: GoalSegment) => (x.tone || x.state !== 'done' ? feedbackPaint(x.tone, s) : (t: string) => t)
  const segments = bar.segments.map((x, n) =>
    paint(x)(SEGMENT_LINES[x.state].repeat(segmentCells(bar, width - at - 1, n))),
  )

  return `${' '.repeat(at)}${segments.join(' '.repeat(SEGMENT_GAP_CELLS))}`
}
