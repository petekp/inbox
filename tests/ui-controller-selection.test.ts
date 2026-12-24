import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withCollapse } from '../core/view/collapse'
import { FOLD_QUIET_MS, PRESS_GUARD_MS } from '../core/view/timing'
import { collapsedOf, isGuardedPress, openRowOf, selectedOf } from '../core/view/ui-controller-selection'
import { COLLAPSE_WAIT_MS, type UiState } from '../core/view/ui-controller-types'
import { closedShown, earlierLabel, earlierPresses } from '../core/view/closed-fold'
import type { LastAction, Session } from '../types'
import {
  closedByAgent,
  finding,
  kinds,
  openOn,
  question,
  read,
  send,
  sessionWith,
  T0,
  viewOf,
  withFindings,
  withItems,
  withLastAction,
} from './ui-controller-helpers'

const THREE = sessionWith({ items: [question('i1'), question('i2'), question('i3')] })
const answer = (id: string) => ({ action: 'answer', id, option: 'Yes' }) as const
const LATER = T0 + 10 + FOLD_QUIET_MS

test('with no row picked, the first waiting row is selected and drawn open', () => {
  const { ui } = openOn(THREE)
  expect(ui.selection.needsYou.id).toBe(null)
  expect(selectedOf(ui, viewOf(THREE, ui, T0), 'needsYou')).toBe('i1')
  expect(openRowOf(ui, viewOf(THREE, ui, T0), 'needsYou')).toBe('i1')
})

test('a second click on a row a click just opened is dropped until the guard ends, and a key press is not', () => {
  const { ui } = openOn(THREE)
  const clicked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'click' }, T0 + 10)
  const early = send(clicked.ui, THREE, { type: 'press', press: answer('i2'), by: 'click' }, T0 + 20)
  expect(kinds(early.commands)).toEqual([])
  const byKey = send(clicked.ui, THREE, { type: 'press', press: answer('i2'), by: 'key' }, T0 + 20)
  expect(kinds(byKey.commands)).toEqual(['press'])
  const late = send(clicked.ui, THREE, { type: 'press', press: answer('i2'), by: 'click' }, T0 + 10 + PRESS_GUARD_MS)
  expect(kinds(late.commands)).toEqual(['press'])
  expect(clicked.nextWakeAt).toBe(T0 + 10 + PRESS_GUARD_MS)
})

test('when the agent closes the picked row, the cursor moves to the next waiting row and reveals it', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const run = read(picked.ui, closedByAgent(THREE, 'i2', LATER), LATER)
  expect(run.ui.selection.needsYou.id).toBe('i3')
  expect(run.commands).toContainEqual({ kind: 'reveal', tab: 'needsYou', id: 'i3', closedId: 'i2' })
})

test('when the agent closes the last waiting row, the cursor moves back to the nearest one before it', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i3', by: 'key' }, T0 + 10)
  const run = read(picked.ui, closedByAgent(THREE, 'i3', LATER), LATER)
  expect(run.ui.selection.needsYou.id).toBe('i2')
})

test('the agent’s close of the picked row waits while the list is in use, then moves once the list is quiet', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const closed = closedByAgent(THREE, 'i2', T0 + 20)
  const held = read(picked.ui, closed, T0 + 20)
  expect(held.ui.selection.needsYou.id).toBe('i2')
  expect(held.nextWakeAt).toBe(T0 + 10 + FOLD_QUIET_MS)
  const early = send(held.ui, closed, { type: 'tick' }, T0 + 9 + FOLD_QUIET_MS)
  expect(early.ui.selection.needsYou.id).toBe('i2')
  const due = send(early.ui, closed, { type: 'tick' }, T0 + 10 + FOLD_QUIET_MS)
  expect(due.ui.selection.needsYou.id).toBe('i3')
  expect(due.commands).toContainEqual({ kind: 'reveal', tab: 'needsYou', id: 'i3', closedId: 'i2' })
})

test('a held close moves the cursor on the first event after the list goes quiet, not only on a tick', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const closed = closedByAgent(THREE, 'i2', T0 + 20)
  const held = read(picked.ui, closed, T0 + 20)
  const late = send(held.ui, closed, { type: 'visible', isVisible: true }, T0 + 500 + FOLD_QUIET_MS)
  expect(late.ui.selection.needsYou.id).toBe('i3')
})

test('closes the agent made on two tabs in one read each move their own tab’s cursor once the list is quiet', () => {
  const both = withFindings(THREE, [finding('f1'), finding('f2'), finding('f3')])
  const { ui } = openOn(both)
  const asks = send(ui, both, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const finds = send(asks.ui, both, { type: 'show-tab', tab: 'findings' }, T0 + 11)
  const picked = send(finds.ui, both, { type: 'select', tab: 'findings', id: 'f2', by: 'key' }, T0 + 12)
  const closed = closedByAgent(closedByAgent(both, 'i2', T0 + 20), 'f2', T0 + 20)
  const held = read(picked.ui, closed, T0 + 20)
  expect(held.ui.selection.needsYou.id).toBe('i2')
  expect(held.ui.selection.findings.id).toBe('f2')
  const due = send(held.ui, closed, { type: 'tick' }, T0 + 12 + FOLD_QUIET_MS)
  expect(due.ui.selection.needsYou.id).toBe('i3')
  expect(due.ui.selection.findings.id).toBe('f1')
})

test('a row the person’s own press closed moves the cursor at once, even while the list is in use', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const pressed = send(picked.ui, THREE, { type: 'press', press: answer('i2'), by: 'key' }, T0 + 20)
  const run = read(pressed.ui, closedByAgent(THREE, 'i2', T0 + 30), T0 + 30)
  expect(run.ui.selection.needsYou.id).toBe('i3')
})

test('a click that closes its row guards the row the cursor moves to against a second click, and a key press does not', () => {
  const { ui } = openOn(THREE)
  const closedBy = (by: 'click' | 'key') => {
    const pressed = send(ui, THREE, { type: 'press', press: answer('i1'), by }, T0 + 10 + PRESS_GUARD_MS)
    return read(pressed.ui, closedByAgent(THREE, 'i1', T0 + 20 + PRESS_GUARD_MS), T0 + 20 + PRESS_GUARD_MS).ui
  }
  const clicked = closedBy('click')
  expect(clicked.selection.needsYou.id).toBe('i2')
  expect(isGuardedPress(clicked, 'needsYou', 'i2', 'click', T0 + 30 + PRESS_GUARD_MS)).toBe(true)
  expect(isGuardedPress(clicked, 'needsYou', 'i2', 'click', T0 + 20 + 2 * PRESS_GUARD_MS)).toBe(false)
  expect(closedBy('key').selection.needsYou.guard).toBe(null)
})

test('a row with its field open keeps the cursor when the agent closes it', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const typing = send(picked.ui, THREE, { type: 'open-field', id: 'i2' }, T0 + 20)
  const run = read(typing.ui, closedByAgent(THREE, 'i2', LATER), LATER)
  expect(run.ui.selection.needsYou.id).toBe('i2')
  expect(run.ui.typing).toBe('i2')
})

test('j and k step through the look’s own order and wrap past either end', () => {
  const { ui } = openOn(THREE)
  const ids = ['i1', 'i2', 'i3']
  const down = send(ui, THREE, { type: 'step', by: 1, ids }, T0 + 10)
  expect(down.ui.selection.needsYou.id).toBe('i2')
  expect(down.commands).toEqual([{ kind: 'reveal', tab: 'needsYou', id: 'i2', closedId: null }])
  const up = send(ui, THREE, { type: 'step', by: -1, ids }, T0 + 10)
  expect(up.ui.selection.needsYou.id).toBe('i3')
  expect(down.ui.selection.needsYou.guard).toBe(null)
  const none = send(ui, THREE, { type: 'step', by: 1, ids: [] }, T0 + 10)
  expect(none.ui.selection).toEqual(ui.selection)
})

test('a title press selects another row, collapses the open one, and expands a collapsed one', () => {
  const { ui } = openOn(THREE)
  const other = send(ui, THREE, { type: 'title-press', id: 'i2', by: 'key' }, T0 + 10)
  expect(other.ui.selection.needsYou.id).toBe('i2')
  expect(other.commands).toEqual([])
  const collapsed = send(other.ui, THREE, { type: 'title-press', id: 'i2', by: 'key' }, T0 + 20)
  expect(collapsed.commands).toEqual([{ kind: 'save-collapse', id: 'i2', isCollapsed: true }])
  expect(openRowOf(collapsed.ui, viewOf(THREE, collapsed.ui, T0 + 20), 'needsYou')).toBe(null)
  const expanded = send(collapsed.ui, THREE, { type: 'title-press', id: 'i2', by: 'key' }, T0 + 30)
  expect(expanded.commands).toEqual([{ kind: 'save-collapse', id: 'i2', isCollapsed: false }])
  expect(openRowOf(expanded.ui, viewOf(THREE, expanded.ui, T0 + 30), 'needsYou')).toBe('i2')
})

test('a second title click inside the guard does not collapse the row the first click opened', () => {
  const { ui } = openOn(THREE)
  const opened = send(ui, THREE, { type: 'title-press', id: 'i2', by: 'click' }, T0 + 10)
  const again = send(opened.ui, THREE, { type: 'title-press', id: 'i2', by: 'click' }, T0 + 20)
  expect(again.commands).toEqual([])
  const after = send(opened.ui, THREE, { type: 'title-press', id: 'i2', by: 'click' }, T0 + 10 + PRESS_GUARD_MS)
  expect(kinds(after.commands)).toEqual(['save-collapse'])
})

test('collapsing the row that opened by default pins the cursor there, so the next row does not open', () => {
  const { ui } = openOn(THREE)
  const run = send(ui, THREE, { type: 'collapse', id: 'i1', isCollapsed: true }, T0 + 10)
  expect(run.ui.selection.needsYou.id).toBe('i1')
  expect(openRowOf(run.ui, viewOf(THREE, run.ui, T0 + 10), 'needsYou')).toBe(null)
})

test('a collapse waits for the view to show it, and is dropped once it does or after the wait', () => {
  const { ui } = openOn(THREE)
  const run = send(ui, THREE, { type: 'collapse', id: 'i1', isCollapsed: true }, T0 + 10)
  expect(run.ui.collapses.i1).toEqual({ isCollapsed: true, at: T0 + 10 })
  expect(read(run.ui, THREE, T0 + 20).ui.collapses).toEqual(run.ui.collapses)
  expect(read(run.ui, withCollapse(THREE, 'i1', true, T0 + 10), T0 + 20).ui.collapses).toEqual({})
  expect(read(run.ui, THREE, T0 + 10 + COLLAPSE_WAIT_MS).ui.collapses).toEqual({})
})

test('a row that arrives opens when the picked row is collapsed, and not when it draws open', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const four = withItems(THREE, [question('i1'), question('i2'), question('i3'), question('i4')])
  expect(read(picked.ui, four, T0 + 20).ui.selection.needsYou.id).toBe('i2')
  const collapsed = send(picked.ui, THREE, { type: 'collapse', id: 'i2', isCollapsed: true }, T0 + 15)
  expect(read(collapsed.ui, four, T0 + 20).ui.selection.needsYou.id).toBe('i4')
})

test('with no row picked, rows that arrive keep the open row while the look shows, and leave the cursor unpicked while it is closed', () => {
  const { ui } = openOn(THREE)
  const four = withItems(THREE, [question('i4'), question('i1'), question('i2'), question('i3')])
  expect(read(ui, four, T0 + 20).ui.selection.needsYou.id).toBe('i1')
  const closed = send(ui, THREE, { type: 'closed' }, T0 + 10)
  expect(read(closed.ui, four, T0 + 20).ui.selection.needsYou.id).toBe(null)
})

test('the cursor follows its row’s place when rows above it leave', () => {
  const { ui } = openOn(THREE)
  const picked = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'i3', by: 'key' }, T0 + 10)
  expect(picked.ui.selection.needsYou.index).toBe(2)
  const run = read(picked.ui, withItems(THREE, [question('i2'), question('i3')]), LATER)
  expect(run.ui.selection.needsYou).toEqual({ id: 'i3', index: 1, guard: null })
})

test('each Show earlier press lists 30 more Closed lines, and closing the fold goes back to the newest 3', () => {
  const { ui } = openOn(THREE)
  const lines = Array.from({ length: 40 }, (_, n) => ({ id: `c${n}` }))
  const listed = (state: UiState) => closedShown(lines, new Set(), earlierPresses(state.closedAll, 'question')).length
  const open = send(ui, THREE, { type: 'fold', fold: 'question', isOpen: true }, T0 + 10)
  expect(listed(open.ui)).toBe(3)
  expect(earlierLabel(40, 3)).toBe('Show 30 earlier')
  const once = send(open.ui, THREE, { type: 'earlier', fold: 'question' }, T0 + 20)
  expect(listed(once.ui)).toBe(33)
  expect(earlierLabel(40, 33)).toBe('Show 7 earlier')
  const twice = send(once.ui, THREE, { type: 'earlier', fold: 'question' }, T0 + 30)
  expect(listed(twice.ui)).toBe(40)
  expect(earlierLabel(40, 40)).toBe(null)
  const shut = send(twice.ui, THREE, { type: 'fold', fold: 'question', isOpen: false }, T0 + 40)
  const reopened = send(shut.ui, THREE, { type: 'fold', fold: 'question', isOpen: true }, T0 + 50)
  expect(listed(reopened.ui)).toBe(3)
})

test('a collapse the person made shows at once, before the view lists it', () => {
  const { ui } = openOn(THREE)
  const run = send(ui, THREE, { type: 'collapse', id: 'i2', isCollapsed: true }, T0 + 10)
  const view = viewOf(THREE, run.ui, T0 + 10)
  expect(view.collapsed).not.toContain('i2')
  expect(collapsedOf(run.ui, view)).toContain('i2')
})

test('a cursor on a line that is not a row stays there as rows change, and a row a press pinned moves off once it leaves', () => {
  const { ui } = openOn(THREE)
  const onFold = send(ui, THREE, { type: 'select', tab: 'needsYou', id: 'fold:question', by: 'key' }, T0 + 10)
  const four = withItems(THREE, [question('i1'), question('i2'), question('i3'), question('i4')])
  expect(read(onFold.ui, four, LATER).ui.selection.needsYou.id).toBe('fold:question')
  const pressed = send(ui, THREE, { type: 'press', press: answer('i1'), by: 'key' }, T0 + 10)
  expect(pressed.ui.selection.needsYou).toEqual({ id: 'i1', index: 0, guard: null })
  const left = read(pressed.ui, withItems(THREE, [question('i2'), question('i3')]), LATER)
  expect(left.ui.selection.needsYou.id).toBe('i2')
})

const queuedReply: LastAction = {
  kind: 'handoff',
  action: 'type',
  text: 'Reply',
  reply: 'go with B',
  at: T0,
  turnsStarted: 0,
  delivery: { state: 'queued', message: 'go with B' },
}
const SENT = { error: null, note: null, isUnconfirmed: false }
const openRow = (s: Session, ui: Parameters<typeof openRowOf>[0], now: number) =>
  openRowOf(ui, viewOf(s, ui, now), 'needsYou')

test('a selected row whose reply is queued draws collapsed, and each title press opens or folds it without saving', () => {
  const s = withLastAction(THREE, 'i2', queuedReply)
  const picked = send(openOn(s).ui, s, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, LATER)
  expect(openRow(s, picked.ui, LATER)).toBe(null)
  const opened = send(picked.ui, s, { type: 'title-press', id: 'i2', by: 'key' }, LATER)
  expect(openRow(s, opened.ui, LATER)).toBe('i2')
  const folded = send(opened.ui, s, { type: 'title-press', id: 'i2', by: 'key' }, LATER)
  expect(openRow(s, folded.ui, LATER)).toBe(null)
  expect(kinds([...opened.commands, ...folded.commands])).not.toContain('save-collapse')
  const again = send(
    opened.ui,
    s,
    { type: 'press', press: { action: 'type', id: 'i2', text: 'go with C' }, by: 'key' },
    LATER,
  )
  expect(openRow(s, again.ui, LATER)).toBe('i2')
  const taken = send(again.ui, s, { type: 'press-settled', pressId: opened.ui.nextPressId, outcome: SENT }, LATER)
  expect(collapsedOf(taken.ui, viewOf(s, taken.ui, LATER))).toContain('i2')
  expect(openRow(s, taken.ui, LATER)).toBe('i3')
})

test('a row whose reply is queued folds again once the cursor leaves it', () => {
  const s = withLastAction(THREE, 'i2', queuedReply)
  const picked = send(openOn(s).ui, s, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, LATER)
  const opened = send(picked.ui, s, { type: 'collapse', id: 'i2', isCollapsed: false }, LATER)
  const away = send(opened.ui, s, { type: 'select', tab: 'needsYou', id: 'i3', by: 'key' }, LATER)
  const back = send(away.ui, s, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, LATER)
  expect(openRow(s, opened.ui, LATER)).toBe('i2')
  expect(openRow(s, back.ui, LATER)).toBe(null)
})

const settle = { type: 'press-settled', pressId: 1, outcome: SENT } as const
const repliedOn = (id: string, by: 'key' | 'click' = 'key', s = THREE) => {
  const picked = send(openOn(s).ui, s, { type: 'select', tab: 'needsYou', id, by: 'key' }, LATER)

  return send(picked.ui, s, { type: 'press', press: { action: 'type', id, text: 'go with B' }, by }, LATER).ui
}
const taken = (ui: UiState, s: Session) => send(read(ui, s, LATER).ui, s, settle, LATER).ui

test('a reply keeps its row open while its press is out, then folds it and opens the next row once the host takes it', () => {
  const replied = repliedOn('i2')
  expect(openRow(THREE, replied, LATER)).toBe('i2')
  const handedOff = withLastAction(THREE, 'i2', queuedReply)
  const queued = taken(replied, handedOff)
  expect(openRow(handedOff, queued, LATER)).toBe('i3')
  const answered = { ...handedOff, presence: { ...handedOff.presence, turnsStarted: 1, turnsApplied: 1 } }
  const back = send(queued, answered, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, LATER)
  expect(collapsedOf(back.ui, viewOf(answered, back.ui, LATER))).not.toContain('i2')
  expect(openRow(answered, back.ui, LATER)).toBe('i2')
  expect(taken(repliedOn('i3'), withLastAction(THREE, 'i3', queuedReply)).selection.needsYou.id).toBe('i2')
})

test('a second reply on a row still handed off moves on too, guards the next row after a click, and opens nothing when no row waits', () => {
  const again = { ...queuedReply, at: LATER }
  const first = withLastAction(THREE, 'i2', { ...queuedReply, reply: 'go with A' })
  const clicked = read(repliedOn('i2', 'click', first), first, LATER).ui
  expect(clicked.selection.needsYou.id).toBe('i2')
  const moved = send(read(clicked, withLastAction(THREE, 'i2', again), LATER).ui, first, settle, LATER)
  expect(moved.commands).toContainEqual({ kind: 'reveal', tab: 'needsYou', id: 'i3', closedId: 'i2' })
  expect(isGuardedPress(moved.ui, 'needsYou', 'i3', 'click', LATER + 1)).toBe(true)
  const one = withLastAction(sessionWith({ items: [question('i1')] }), 'i1', queuedReply)
  const alone = taken(repliedOn('i1', 'key', one), one)
  expect(openRow(one, alone, LATER)).toBe(null)
  const asked = withItems(one, [question('i1'), question('i2')])
  expect(openRow(asked, read(alone, asked, LATER + 10).ui, LATER + 10)).toBe('i2')
})

test('the cursor stays once the host takes a reply when the person moved, opened a field or was refused', () => {
  const s = withLastAction(THREE, 'i2', queuedReply)
  const select = (ui: UiState, id: string) =>
    send(ui, THREE, { type: 'select', tab: 'needsYou', id, by: 'key' }, LATER).ui
  const away = select(repliedOn('i2'), 'i1')
  const typing = send(repliedOn('i2'), THREE, { type: 'open-field', id: 'i2' }, LATER).ui
  const cursors = [away, select(away, 'i2'), typing].map(ui => taken(ui, s).selection.needsYou.id)
  expect(cursors).toEqual(['i1', 'i2', 'i2'])
  const refused = send(repliedOn('i2'), THREE, { ...settle, outcome: { ...SENT, error: 'No session' } }, LATER)
  expect([openRow(THREE, refused.ui, LATER), refused.ui.typing]).toEqual(['i2', 'i2'])
})
