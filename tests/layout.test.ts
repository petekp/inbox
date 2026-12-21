import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  actionsOutdent,
  cellNesting,
  pointNesting,
  terminalDeepestAt,
  CHILD_GAP_PT,
  EDGE_PT,
  indentStep,
  statusRowsInsetPt,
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
  const deepestText = (width: number, inset = 0) =>
    width - 2 * EDGE_PT - MARK_PT - inset - STATUS_DEEPEST_DEPTH * indentStep(width, STATUS_INDENT_PT, inset)
  expect(indentStep(360, STATUS_INDENT_PT)).toBe(MARK_PT)
  expect(deepestText(220) >= MIN_TEXT_COLUMN_PT).toBe(true)
  expect(indentStep(140, STATUS_INDENT_PT)).toBe(MIN_STEP_PT)
  expect(deepestText(202)).toBe(MIN_TEXT_COLUMN_PT)
  expect(deepestText(202, statusRowsInsetPt(true))).toBe(MIN_TEXT_COLUMN_PT)
  const steps = Array.from({ length: 300 }, (_, n) => indentStep(100 + n, STATUS_INDENT_PT))
  expect(steps.every((step, n) => n === 0 || (step >= (steps[n - 1] ?? 0) && step - (steps[n - 1] ?? 0) <= 1))).toBe(
    true,
  )
})

test('in whole cells, a nested Status row takes the full step while its deepest row keeps a long word, then the narrow step, then levels an open done fold, one step sooner under a met goal', () => {
  const full = { step: STATUS_STEP_CELLS.full, isDoneFoldLevel: false }
  const narrow = { step: STATUS_STEP_CELLS.narrow, isDoneFoldLevel: false }
  const level = { step: STATUS_STEP_CELLS.narrow, isDoneFoldLevel: true }
  const nesting = (columns: number, isGoalMet: boolean) => cellNesting(columns, 3, terminalDeepestAt(isGoalMet))

  expect([22, 21, 19, 18].map(c => nesting(c, false))).toEqual([full, narrow, narrow, level])
  expect([25, 24, 21, 20].map(c => nesting(c, true))).toEqual([full, narrow, narrow, level])
  expect(22 - 3 - STATUS_DEEPEST_DEPTH * STATUS_STEP_CELLS.full).toBe(MIN_TEXT_COLUMN_CELLS)
  expect(19 - 3 - STATUS_DEEPEST_DEPTH * STATUS_STEP_CELLS.narrow).toBe(MIN_TEXT_COLUMN_CELLS)
})

test('in points, a nested Status row shrinks its step, then a met goal’s inset down to a step, then levels an open done fold', () => {
  const at = (step: number, inset: number, isDoneFoldLevel: boolean) => ({ step, inset, isDoneFoldLevel })
  const nesting = (width: number, isGoalMet: boolean) => pointNesting(width, STATUS_INDENT_PT, isGoalMet)

  expect([360, 172, 171, 144].map(w => nesting(w, false))).toEqual([
    at(MARK_PT, 0, false),
    at(MIN_STEP_PT, 0, false),
    at(MIN_STEP_PT, 0, true),
    at(MIN_STEP_PT, 0, true),
  ])
  expect([360, 196, 190, 184, 183, 144].map(w => nesting(w, true))).toEqual([
    at(MARK_PT, MARK_PT, false),
    at(MIN_STEP_PT, MARK_PT, false),
    at(MIN_STEP_PT, 18, false),
    at(MIN_STEP_PT, MIN_STEP_PT, false),
    at(MIN_STEP_PT, MIN_STEP_PT, true),
    at(MIN_STEP_PT, MIN_STEP_PT, true),
  ])
  const insets = Array.from({ length: 300 }, (_, n) => nesting(100 + n, true).inset)
  expect(insets.every((inset, n) => n === 0 || Math.abs(inset - (insets[n - 1] ?? 0)) <= 1)).toBe(true)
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
