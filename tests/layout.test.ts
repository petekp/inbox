import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  actionsOutdent,
  cellStep,
  terminalDeepestAt,
  CHILD_GAP_PT,
  EDGE_PT,
  indentStep,
  openRowCells,
  openRowColumns,
  MARK_PT,
  MIN_STEP_PT,
  MIN_TEXT_COLUMN_CELLS,
  MIN_TEXT_COLUMN_PT,
  STATUS_DEEPEST_DEPTH,
  STATUS_INDENT_PT,
  STATUS_STEP_CELLS,
  HEAD_GAP_PT,
  INSIDE_GAP_PT,
  ITEM_GAP_PT,
  LIST_GAP_PT,
  LIST_MARGIN_PT,
  ROW_PAD_PT,
  SECTION_GAP_PT,
} from '../core/view/layout'

test('the gaps rise from inside an item to between sections', () => {
  const gaps = [INSIDE_GAP_PT, LIST_GAP_PT, CHILD_GAP_PT, ITEM_GAP_PT, SECTION_GAP_PT]
  expect([...new Set(gaps)].sort((a, b) => a - b)).toEqual(gaps)
})

test('a heading sits closer to its first item than two items sit, so it reads as part of what it heads', () => {
  expect(HEAD_GAP_PT < ITEM_GAP_PT).toBe(true)
})

test('two rows’ padding fills the gap between them, and a list’s title and fold sit closer to its rows’ text than two rows’ text', () => {
  expect(2 * ROW_PAD_PT).toBe(ITEM_GAP_PT)
  expect(LIST_MARGIN_PT + ROW_PAD_PT < ITEM_GAP_PT).toBe(true)
})

test('a nested Status row keeps whole words in a narrow tab: every indent step shrinks alike, never under its floor', () => {
  const deepestText = (width: number) =>
    width - 2 * EDGE_PT - MARK_PT - STATUS_DEEPEST_DEPTH * indentStep(width, STATUS_INDENT_PT)
  expect(indentStep(360, STATUS_INDENT_PT)).toBe(MARK_PT)
  expect(deepestText(220) >= MIN_TEXT_COLUMN_PT).toBe(true)
  expect(indentStep(140, STATUS_INDENT_PT)).toBe(MIN_STEP_PT)
  expect(deepestText(172)).toBe(MIN_TEXT_COLUMN_PT)
  const steps = Array.from({ length: 300 }, (_, n) => indentStep(100 + n, STATUS_INDENT_PT))
  expect(steps.every((step, n) => n === 0 || (step >= (steps[n - 1] ?? 0) && step - (steps[n - 1] ?? 0) <= 1))).toBe(
    true,
  )
})

test('in whole cells, a nested Status row takes the full step while its deepest row keeps a long word, then the narrow step', () => {
  const { full, narrow } = STATUS_STEP_CELLS

  expect([19, 18, 10].map(columns => cellStep(columns, 3, terminalDeepestAt))).toEqual([full, narrow, narrow])
  expect(19 - 3 - STATUS_DEEPEST_DEPTH * full).toBe(MIN_TEXT_COLUMN_CELLS)
})

test('an open row’s answers and buttons sit the Status page’s step in, and the step shrinks in a narrow pane without a jump', () => {
  const rooms = Array.from({ length: 300 }, (_, n) => openRowColumns(60 + n))

  expect(openRowColumns(360)).toEqual({ step: MARK_PT, trunk: 6, armEnd: MARK_PT - 4 })
  expect(openRowColumns(60).step).toBe(MIN_STEP_PT)
  expect(rooms.every(({ step, trunk, armEnd }) => 0 < trunk && trunk < armEnd && armEnd < step)).toBe(true)
  expect(rooms.every(({ step }, n) => Math.abs(step - (rooms[n - 1]?.step ?? step)) <= 1)).toBe(true)
  expect([60, 10].map(columns => openRowCells(columns, 3))).toEqual([STATUS_STEP_CELLS.full, STATUS_STEP_CELLS.narrow])
})

test('a Status row’s buttons gain the mark column as the indent step shrinks, and slide with the width without a jump', () => {
  const buttonsAt = (width: number, depth: number) => {
    const step = indentStep(width, STATUS_INDENT_PT)
    return depth * step - actionsOutdent(step, STATUS_INDENT_PT)
  }
  expect(actionsOutdent(indentStep(360, STATUS_INDENT_PT), STATUS_INDENT_PT)).toBe(0)
  expect(actionsOutdent(indentStep(140, STATUS_INDENT_PT), STATUS_INDENT_PT)).toBe(MARK_PT)
  for (let depth = 1; depth <= STATUS_DEEPEST_DEPTH; depth++) {
    const at = Array.from({ length: 300 }, (_, n) => buttonsAt(100 + n, depth))
    expect(at.every((x, n) => n === 0 || Math.abs(x - (at[n - 1] ?? 0)) <= 2)).toBe(true)
  }
})
