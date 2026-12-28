import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { RowPress } from '../core/domain/presses'
import { rowKeyPlan } from '../core/view/action-plan'
import { FOLD_QUIET_MS } from '../core/view/timing'
import { restoredUi } from '../core/view/ui-controller'
import { allRows } from '../core/view/rows'
import type { UiState } from '../core/view/ui-controller-types'
import type { Session } from '../types'
import {
  closedByAgent,
  openOn,
  question,
  read,
  send,
  sessionWith,
  T0,
  viewOf,
  withItems,
} from './ui-controller-helpers'

const THREE = sessionWith({ items: [question('i1'), question('i2'), question('i3')] })
const LATER = T0 + 10 + FOLD_QUIET_MS
const CLOSED = closedByAgent(THREE, 'i2', LATER)
const WITH_NEW_ASK = withItems(CLOSED, [...CLOSED.ledger.items, question('i4', LATER + 5)])

function draftLeftOnI2(): UiState {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const typing = send(picked.ui, THREE, { type: 'open-field', id: 'i2' }, T0 + 20)
  const drafted = send(typing.ui, THREE, { type: 'edit-draft', id: 'i2', text: 'Call it hello' }, T0 + 30)
  return send(drafted.ui, THREE, { type: 'close-field', id: 'i2', isDiscard: false }, T0 + 40).ui
}

const rowState = (s: Session, ui: UiState, now: number, id: string) =>
  allRows(viewOf(s, ui, now)).find(r => r.id === id)?.state

test('a row whose field the person closed with a draft keeps the cursor when the agent closes it, and says its draft is kept', () => {
  const run = read(draftLeftOnI2(), CLOSED, LATER)
  expect(run.ui.selection.needsYou.id).toBe('i2')
  expect(run.ui.typing).toBe(null)
  expect(run.ui.heldClose.needsYou).toBeUndefined()
  expect(run.commands.filter(c => c.kind === 'reveal')).toEqual([])
  expect(rowState(CLOSED, run.ui, LATER, 'i2')).toMatchObject({ is: 'held', label: 'Handled · Your draft is kept' })
})

test('a row held under its open field keeps the connector its answers had, and a row with no answers stays without one', () => {
  const kept = [['Node', 'Deno'], []].map(options => {
    const asked = sessionWith({ items: [{ ...question('i1'), options }] })
    const { ui } = send(openOn(asked).ui, asked, { type: 'open-field', id: 'i1' }, T0 + 10)
    const closed = closedByAgent(asked, 'i1', LATER)
    const row = allRows(viewOf(closed, read(ui, closed, LATER).ui, LATER)).find(r => r.id === 'i1')
    if (!row) throw new Error('the held row is drawn')

    return [row.state.is, rowKeyPlan(row, false).connector]
  })
  expect(kept).toEqual([
    ['held', 'answers'],
    ['held', null],
  ])
})

test('a new ask takes the cursor from a held row, which stays held with its draft, across a reload too, until the person picks it again', () => {
  const held = read(draftLeftOnI2(), CLOSED, LATER).ui
  const arrived = read(held, WITH_NEW_ASK, LATER + 10)
  expect(arrived.ui.selection.needsYou.id).toBe('i4')
  expect(rowState(WITH_NEW_ASK, arrived.ui, LATER + 10, 'i2')?.is).toBe('held')

  const reloaded = read(restoredUi(arrived.ui), WITH_NEW_ASK, LATER + 20)
  expect(reloaded.ui.selection.needsYou.id).toBe('i4')
  expect(rowState(WITH_NEW_ASK, reloaded.ui, LATER + 20, 'i2')?.is).toBe('held')
  expect(reloaded.ui.drafts.i2?.text).toBe('Call it hello')

  const back = send(reloaded.ui, WITH_NEW_ASK, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, LATER + 30)
  const opened = send(back.ui, WITH_NEW_ASK, { type: 'open-field', id: 'i2' }, LATER + 40)
  expect(opened.ui.typing).toBe('i2')
  expect(opened.ui.drafts.i2?.text).toBe('Call it hello')
})

test('a new ask does not take the cursor from a held row while its field is open', () => {
  const held = read(draftLeftOnI2(), CLOSED, LATER).ui
  const typing = send(held, CLOSED, { type: 'open-field', id: 'i2' }, LATER + 5)
  const arrived = read(typing.ui, WITH_NEW_ASK, LATER + 10)
  expect(arrived.ui.selection.needsYou.id).toBe('i2')
  expect(arrived.ui.typing).toBe('i2')
})

test('a row held by an open field with no words does not say a draft is kept, until the person types', () => {
  const opened = send(openOn(THREE).ui, THREE, { type: 'open-field', id: 'i2' }, T0 + 10)
  const held = read(opened.ui, CLOSED, LATER).ui
  expect(rowState(CLOSED, held, LATER, 'i2')).toMatchObject({ is: 'held', label: 'Handled' })

  const typed = send(held, CLOSED, { type: 'edit-draft', id: 'i2', text: 'Call it hello' }, LATER + 10)
  expect(typed.commands).toContainEqual({ kind: 'read' })
  expect(rowState(CLOSED, typed.ui, LATER + 10, 'i2')).toMatchObject({ label: 'Handled · Your draft is kept' })
})

test('while a row’s own reply is out, no other button answers or closes the row until Cancel, and other words and other rows still go out', () => {
  const typing = send(openOn(THREE).ui, THREE, { type: 'open-field', id: 'i1' }, T0 + 10)
  const reply = { action: 'type', id: 'i1', text: 'Use Node' } as const
  const { ui } = send(typing.ui, THREE, { type: 'press', press: reply, by: 'key' }, T0 + 20)
  const pressed = (press: RowPress) =>
    send(ui, THREE, { type: 'press', press, by: 'key' }, T0 + 30).commands.flatMap(c =>
      c.kind === 'press' ? [c.press] : [],
    )
  const over: RowPress[] = [
    { action: 'answer', id: 'i1', option: 'Yes' },
    { action: 'done', id: 'i1' },
    { action: 'dismiss', id: 'i1' },
    { action: 'explain', id: 'i1' },
  ]
  expect(over.flatMap(pressed)).toEqual([])

  const allowed: RowPress[] = [
    { action: 'undo', id: 'i1' },
    { action: 'type', id: 'i1', text: 'Use Bun' },
    { action: 'answer', id: 'i2', option: 'Yes' },
  ]
  expect(allowed.flatMap(pressed)).toEqual(allowed)

  const cancelled = send(ui, THREE, { type: 'press', press: { action: 'undo', id: 'i1' }, by: 'click' }, T0 + 30)
  const answer: RowPress = { action: 'answer', id: 'i1', option: 'Yes' }
  const answered = send(cancelled.ui, THREE, { type: 'press', press: answer, by: 'click' }, T0 + 1_000)
  expect(answered.commands).toContainEqual(expect.objectContaining({ kind: 'press', press: answer }))
})
