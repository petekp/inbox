import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { UiState } from '../core/view/ui-controller-types'
import type { RowPress } from '../core/domain/presses'
import type { LastAction, Session } from '../types'
import { kinds, openOn, read, replyAction, send, sessionWith, T0, withLastAction } from './ui-controller-helpers'
import { after } from './status-helpers'

const ERRORS = 'Import errors name the bad row'
const GUIDE = 'Import guide matches the new flow'
const TYPED = 'Large files import in a minute'

const EMPTY = sessionWith({})
const SUGGESTING: Session = {
  ...EMPTY,
  ledger: {
    ...EMPTY.ledger,
    overview: after(
      null,
      `NEW: working | Import | begun\nSUGGEST: ${ERRORS} | Three files failed | Add the row number\nSUGGEST: ${GUIDE} | It shows the old button | Update the steps`,
      T0,
    ),
  },
}

const startOf = (text: string): RowPress => ({ action: 'start-goal', id: 'goal', text })
const UNDO: RowPress = { action: 'undo', id: 'goal' }

const pressed = (ui: UiState, press: RowPress, now: number) =>
  send(ui, SUGGESTING, { type: 'press', press, by: 'click' }, now)

function typedGoal(ui: UiState, s: Session, now: number) {
  const typing = send(ui, s, { type: 'open-field', id: 'goal', seed: ERRORS }, now)
  const drafted = send(typing.ui, s, { type: 'edit-draft', id: 'goal', text: TYPED }, now + 10)
  const press: RowPress = { action: 'type', id: 'goal', text: TYPED }

  return send(drafted.ui, s, { type: 'press', press, by: 'key' }, now + 20).ui
}

const settledLast = (ui: UiState, now: number): UiState => {
  const outcome = { error: null, note: null, isUnconfirmed: false }

  return send(ui, SUGGESTING, { type: 'press-settled', pressId: ui.nextPressId - 1, outcome }, now).ui
}

function wordsAfterRemove(ui: UiState, saved: LastAction, now: number): string | undefined {
  const shown = read(ui, withLastAction(SUGGESTING, 'goal', saved), now)
  const removed = read(shown.ui, SUGGESTING, now + 60_000)

  return send(removed.ui, SUGGESTING, { type: 'open-field', id: 'goal', seed: ERRORS }, now + 60_010).ui.drafts.goal
    ?.text
}

test('a second Undo of a started goal goes out while the first is still out, and pressing it twice sends it once', () => {
  let { ui } = openOn(SUGGESTING, T0, 'overview')
  const presses = [startOf(ERRORS), UNDO, startOf(GUIDE), UNDO]
  for (const [n, press] of presses.entries()) {
    const run = pressed(ui, press, T0 + 1_000 * (n + 1))
    expect(kinds(run.commands)).toEqual(['press'])
    ui = run.ui
  }

  expect(kinds(pressed(ui, UNDO, T0 + 5_000).commands)).toEqual([])
})

test('Edit opens with the suggestion after a goal typed under an Undo still out was saved and removed', () => {
  const { ui } = openOn(SUGGESTING, T0, 'overview')
  const started = pressed(ui, startOf(ERRORS), T0 + 1_000)
  const undone = pressed(started.ui, UNDO, T0 + 2_000)
  const typed = settledLast(typedGoal(undone.ui, SUGGESTING, T0 + 3_000), T0 + 3_050)

  expect(wordsAfterRemove(typed, replyAction(TYPED, T0 + 3_100), T0 + 3_200)).toBe(ERRORS)
})

test('Edit opens with the suggestion after a goal typed over a started one was removed with its message still queued', () => {
  const { ui } = openOn(SUGGESTING, T0, 'overview')
  const start: LastAction = { kind: 'handoff', action: 'start-goal', text: 'Start this', at: T0 + 500 }
  const started = withLastAction(SUGGESTING, 'goal', start)
  const typed = typedGoal(read(ui, started, T0 + 600).ui, started, T0 + 1_000)
  const queued = replyAction(TYPED, T0 + 1_100, { state: 'queued', message: 'The goal changed.' })

  expect(wordsAfterRemove(typed, queued, T0 + 1_200)).toBe(ERRORS)
})
