import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  FOLD_QUIET_MS,
  SETTLED_MS,
  isSettledInPlace,
  keepsUndoSpace,
  nextFoldAt,
  withListInput,
} from '../core/view/timing'
import type { Placing } from '../core/view/timing'

const AT = 1_000_000
const DUE = AT + SETTLED_MS
const placing = (now: number, more: Partial<Placing> = {}): Placing => ({
  shownSince: AT - 1,
  lastTypedMessageAt: null,
  listInput: null,
  now,
  settleWindowMs: SETTLED_MS,
  pressOutSince: null,
  ...more,
})

test('the space of a spent Undo stays while the person keeps using the list, closes once they stop, and does not come back', () => {
  const spent = { at: AT, offersUndo: true, canUndo: false }
  const run = withListInput(null, DUE - 100)
  const later = withListInput(null, DUE + 5000)
  expect(keepsUndoSpace({ ...spent, canUndo: true }, placing(DUE - 1))).toBe(false)
  expect(keepsUndoSpace({ ...spent, offersUndo: false }, placing(DUE - 1))).toBe(false)
  expect(keepsUndoSpace(spent, placing(DUE - 1))).toBe(true)
  expect(keepsUndoSpace(spent, placing(DUE))).toBe(false)
  expect(keepsUndoSpace(spent, placing(DUE + 50, { listInput: run }))).toBe(true)
  expect(keepsUndoSpace(spent, placing(DUE - 100 + FOLD_QUIET_MS, { listInput: run }))).toBe(false)
  expect(keepsUndoSpace(spent, placing(DUE + 5001, { listInput: later }))).toBe(false)
  expect(keepsUndoSpace(spent, placing(DUE + 5001, { pressOutSince: DUE - 1 }))).toBe(true)
  expect(keepsUndoSpace(spent, placing(DUE + 5001, { pressOutSince: DUE + 1 }))).toBe(false)
})

test('a row and the space of its spent Undo close in one move', () => {
  const listInput = withListInput(null, DUE - 100)
  const row = { at: AT, offersUndo: true, canUndo: false, delivery: null }
  for (let now = DUE; now < DUE + 2 * FOLD_QUIET_MS; now += 50) {
    const place = placing(now, { listInput })
    expect(keepsUndoSpace(row, place)).toBe(isSettledInPlace(row, place))
  }
})

test('a look wakes when the person stops using the list to close the space of a spent Undo, though its row stays', () => {
  const run = withListInput(null, DUE - 100)
  const row = { at: AT, offersUndo: true, delivery: 'held' } as const

  expect(nextFoldAt([row], placing(DUE + 50, { listInput: run }))).toBe(DUE - 100 + FOLD_QUIET_MS)
})
