import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { isWithAgent } from '../core/view/feedback'
import { PRESS_TIMEOUT_MS } from '../core/view/session-view'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, QUEUED_AFTER_MS } from '../core/view/timing'
import { collapsedOf, isGuardedPress, openRowOf } from '../core/view/ui-controller-selection'
import type { UiState } from '../core/view/ui-controller-types'
import { askedOf } from '../core/domain/responses'
import type { Item, LastAction, Session } from '../types'
import {
  closedByAgent,
  kinds,
  openOn,
  question,
  read,
  send,
  sessionWith,
  T0,
  viewOf,
  withItems,
  withLastAction,
} from './ui-controller-helpers'

const THREE = sessionWith({ items: [question('i1'), question('i2'), question('i3')] })
const LATER = T0 + 10 + FOLD_QUIET_MS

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
const settle = { type: 'press-settled', pressId: 1, outcome: SENT } as const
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

const discussed = (item: Item): LastAction => ({
  kind: 'talk',
  action: 'discuss',
  text: 'Discuss',
  at: T0,
  turnsStarted: 0,
  asked: askedOf(item),
})
const closeFirst = (s: Session) => {
  const picked = send(openOn(s).ui, s, { type: 'select', tab: 'needsYou', id: 'i1', by: 'key' }, T0 + 10).ui
  const pressed = send(
    picked,
    s,
    { type: 'press', press: { action: 'answer', id: 'i1', option: 'Yes' }, by: 'key' },
    LATER,
  )
  const closed = closedByAgent(s, 'i1', LATER)

  return { closed, ui: read(pressed.ui, closed, LATER).ui }
}

test('answering a question opens none the person discussed, and the agent rewriting one opens it again', () => {
  const two = withLastAction(sessionWith({ items: [question('i1'), question('i2')] }), 'i2', discussed(question('i2')))
  const { closed, ui } = closeFirst(two)
  expect(openRow(closed, ui, LATER)).toBe(null)
  expect(viewOf(closed, ui, LATER).needsYou.count).toBe(1)
  const later = LATER + FOLD_QUIET_MS
  const noted = withItems(closed, [{ ...question('i2'), context: 'Why it came up' }])
  expect(openRow(noted, read(ui, noted, later).ui, later)).toBe(null)
  const rewritten = withItems(closed, [{ ...question('i2'), options: ['Now', 'Later'] }])
  expect(openRow(rewritten, read(ui, rewritten, later).ui, later)).toBe('i2')
  const pressed = send(ui, closed, { type: 'title-press', id: 'i2', by: 'key' }, later)
  expect(openRow(closed, pressed.ui, later)).toBe('i2')
})

test('a question the person explained stays closed when one read brings the explanation and the close of the one they were on', () => {
  const two = sessionWith({ items: [question('i1'), question('i2')] })
  const explained: LastAction = { ...discussed(question('i1')), action: 'explain', text: 'Explain' }
  const after = closedByAgent(withLastAction(two, 'i1', explained), 'i2', LATER)
  const explain = { type: 'press', press: { action: 'explain', id: 'i1' }, by: 'click' } as const
  const answer = { type: 'press', press: { action: 'answer', id: 'i2', option: 'Yes' }, by: 'click' } as const
  const goToSecond = (ui: UiState) => send(ui, two, { type: 'title-press', id: 'i2', by: 'click' }, LATER).ui
  const pressedHere = send(
    goToSecond(send(openOn(two).ui, two, explain, T0 + 10).ui),
    two,
    answer,
    LATER + PRESS_GUARD_MS,
  ).ui
  const pressedElsewhere = read(goToSecond(openOn(two).ui), two, LATER).ui
  for (const ui of [pressedHere, pressedElsewhere]) {
    const at = LATER + FOLD_QUIET_MS
    const closed = read(ui, after, at).ui
    expect(openRow(after, closed, at)).toBe(null)
    expect(openRow(after, read(closed, after, at + 10).ui, at + 10)).toBe(null)
  }
})

test('answering a question passes over one whose reply waits and opens the next one', () => {
  const { closed, ui } = closeFirst(withLastAction(THREE, 'i2', queuedReply))
  expect(openRow(closed, ui, LATER)).toBe('i3')
})

const replied = (s: Session): Session => ({ ...s, presence: { ...s.presence, turnsStarted: 1, turnsApplied: 1 } })

test('a question the person asked about is passed over until the agent replies, then opens in the run, and one they answered stays passed over', () => {
  const askedAbout = { ...discussed(question('i2')), action: 'explain', text: 'Explain' }
  const explained = withLastAction(THREE, 'i2', askedAbout)
  const waiting = closeFirst(explained)
  expect(openRow(waiting.closed, waiting.ui, LATER)).toBe('i3')
  const back = closeFirst(replied(explained))
  expect(openRow(back.closed, back.ui, LATER)).toBe('i2')
  expect(viewOf(back.closed, back.ui, LATER).needsYou.count).toBe(2)
  for (const last of [
    { ...askedAbout, delivery: { state: 'failed', reason: 'No session' } },
    { ...askedAbout, delivery: { state: 'unconfirmed', id: 'd1', message: 'Explain' } },
    { ...discussed(question('i2')), kind: 'handoff', action: 'type', text: 'Reply', reply: 'go with B' },
  ] satisfies LastAction[]) {
    const passed = closeFirst(replied(withLastAction(THREE, 'i2', last)))
    expect(openRow(passed.closed, passed.ui, LATER)).toBe('i3')
  }
})

test('a task folds while the agent works on its step, and opens with its results once the reply leaves it open', () => {
  const task: Item = {
    ...question('i2'),
    kind: 'task',
    options: ['Passed', 'Failed'],
    helps: [{ kind: 'run', command: 'npm test', name: null }],
  }
  const ran: LastAction = { ...discussed(task), kind: 'handoff', action: 'step-0', text: 'Run npm test' }
  const s = withLastAction(sessionWith({ items: [question('i1'), task, question('i3')] }), 'i2', ran)
  const rowOf = (at: Session, ui: UiState) => {
    const view = viewOf(at, ui, LATER)
    const row = view.needsYou.tasks.find(r => r.id === 'i2')
    if (!row) throw new Error('the task is not listed')
    return { row, isWithAgent: isWithAgent(row, at.lastActions) }
  }
  const working = openOn(s, T0).ui
  expect(rowOf(s, working)).toMatchObject({ row: { state: { is: 'handedOff' } }, isWithAgent: true })
  const after = replied(s)
  const { ui } = read(working, after, LATER)
  const { row, isWithAgent: isStillWithAgent } = rowOf(after, ui)
  expect([row.state.is, row.hasResponse, isStillWithAgent]).toEqual(['open', false, false])
  expect(row.actions.flatMap(a => (a.press.action === 'answer' ? [a.label] : []))).toEqual(['Passed', 'Failed'])
})

test('a question whose answer was not sent opens again when no other row is open', () => {
  const one = sessionWith({ items: [question('i1')] })
  const { closed, ui } = closeFirst(one)
  expect(openRow(closed, ui, LATER)).toBe(null)
  const failed = withLastAction(one, 'i1', {
    ...discussed(question('i1')),
    kind: 'mark',
    action: 'answer',
    delivery: { state: 'failed', reason: 'No session' },
  })
  expect(openRow(failed, read(ui, failed, LATER).ui, LATER)).toBe('i1')
  expect(openRow(failed, openOn(failed).ui, T0)).toBe(null)
  const back = read(ui, one, LATER).ui
  expect(openRow(one, back, LATER)).toBe(null)
  const refused = send(back, one, { ...settle, outcome: { ...SENT, error: 'No session' } }, LATER).ui
  expect(openRow(one, refused, LATER)).toBe('i1')
})

test('a tab opened fresh passes over a question the person responded to', () => {
  const s = withLastAction(THREE, 'i1', discussed(question('i1')))
  expect(openRow(s, openOn(s).ui, T0)).toBe('i2')
})

test('the row a tab opened by itself stays open when the agent rewrites one above it, or another look responds to it', () => {
  const s = withLastAction(THREE, 'i1', discussed(question('i1')))
  const { ui } = openOn(s)
  const rewritten = withItems(s, [{ ...question('i1'), ask: 'Ship it now?' }, question('i2'), question('i3')])
  expect(openRow(rewritten, read(ui, rewritten, LATER).ui, LATER)).toBe('i2')
  const answeredElsewhere = withLastAction(s, 'i2', discussed(question('i2')))
  expect(openRow(answeredElsewhere, read(ui, answeredElsewhere, LATER).ui, LATER)).toBe('i2')
})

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

test('a key soon after a reply moved the cursor does not press the next row, unless the person moved the cursor since', () => {
  const s = withLastAction(THREE, 'i2', queuedReply)
  const moved = taken(repliedOn('i2'), s)
  const pressAt = (ui: UiState, id: string, at: number) =>
    kinds(send(ui, s, { type: 'press', press: { action: 'answer', id, option: 'Yes' }, by: 'key' }, at).commands)
  expect(moved.selection.needsYou.id).toBe('i3')
  expect(pressAt(moved, 'i3', LATER + PRESS_GUARD_MS - 1)).toEqual([])
  expect(pressAt(moved, 'i3', LATER + PRESS_GUARD_MS)).toEqual(['press'])
  const ids = ['i1', 'i3']
  const up = send(moved, s, { type: 'step', by: -1, ids }, LATER + 1).ui
  expect(pressAt(up, 'i1', LATER + 2)).toEqual(['press'])
  const down = send(up, s, { type: 'step', by: 1, ids }, LATER + 2).ui
  expect(pressAt(down, 'i3', LATER + 3)).toEqual(['press'])
})

const DELIVERED = withLastAction(THREE, 'i2', {
  ...queuedReply,
  delivery: { state: 'arrived' },
})

test('a second reply that gets no answer in time leaves the cursor on its row', () => {
  const late = LATER + PRESS_TIMEOUT_MS
  const ended = send(repliedOn('i2', 'key', DELIVERED), DELIVERED, { type: 'tick' }, late).ui
  expect(ended.pressesOut).toEqual({})
  expect(ended.selection.needsYou.id).toBe('i2')
  expect(read(ended, DELIVERED, late + 1).ui.selection.needsYou.id).toBe('i2')
})

test('discarding a reopened field keeps the row open until the host takes the reply still out', () => {
  const s = withLastAction(THREE, 'i2', { ...queuedReply, reply: 'go with A' })
  const typing = send(repliedOn('i2', 'key', s), s, { type: 'open-field', id: 'i2' }, LATER).ui
  const discarded = send(typing, s, { type: 'close-field', id: 'i2', isDiscard: true }, LATER).ui
  expect(openRow(s, discarded, LATER)).toBe('i2')
  const saved = withLastAction(THREE, 'i2', { ...queuedReply, at: LATER })
  const queuedAt = LATER + QUEUED_AFTER_MS
  expect(openRow(saved, read(discarded, saved, queuedAt).ui, queuedAt)).toBe(null)
})

test('collapsing a row while its reply is out keeps the cursor there once the host takes the reply', () => {
  const collapse = { type: 'collapse', id: 'i2', isCollapsed: true } as const
  for (const s of [THREE, DELIVERED]) {
    const folded = send(repliedOn('i2', 'key', s), s, collapse, LATER).ui
    const saved = withLastAction(THREE, 'i2', { ...queuedReply, at: LATER })
    expect(taken(folded, saved).selection.needsYou.id).toBe('i2')
  }
})
