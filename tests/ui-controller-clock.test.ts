import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NEW_FADE_MS, NEW_HOLD_MS, NEW_STEPS } from '../core/view/arrivals'
import { closeItem } from '../core/domain/ledger-close'
import { QUEUED_AFTER_MS, RUNNING_FRAME_MS, SETTLED_MS, TAB_KEPT_MS } from '../core/view/timing'
import { keptUiStates, noticeOf, restoredUi, rowErrorOf } from '../core/view/ui-controller'
import { readWakeAt } from '../core/view/ui-controller-clock'
import { holdsOf } from '../core/view/ui-controller-reply'
import { freshUi, MAX_KEPT_UI, type UiState } from '../core/view/ui-controller-types'
import type { LastAction, Session } from '../types'
import { AWAY_MS, UNREAD_NOTE_MS } from '../core/domain/presence'
import { personHere } from '../core/runtime/session-presence'
import { FOLD_QUIET_MS, withPointerOnNote } from '../core/view/timing'
import { AWAY_TEXT, leftWithWork, noteOf, said, withNote } from './away-helpers'
import {
  closedByAgent,
  finding,
  LOOK,
  openOn,
  question,
  read,
  send,
  sessionWith,
  T0,
  viewOf,
  withFindings,
} from './ui-controller-helpers'

const S = sessionWith({ items: [question('i1'), question('i2')], findings: [finding('f1')] })
const ANSWER = { sentences: [said('use-now', ['m1'], AWAY_TEXT)], coversTo: T0 }
const REFUSED = { error: 'Not sent.', note: null, isUnconfirmed: false }
const dismissed = (s: Session, id: string, at: number): Session => ({
  ...s,
  ledger: closeItem(s.ledger, id, { how: 'dismissed', outcome: 'dismissed' }, at),
})

test('a look with nothing timed wants no wake', () => {
  expect(openOn(S).nextWakeAt).toBe(null)
})

test('a look that draws running marks as frames wakes on each frame while a mark runs, and a pulsing look does not', () => {
  const frames = openOn(S, T0, 'needsYou', { ...LOOK, runningMarks: 'frames' })
  const helped = send(frames.ui, S, { type: 'show-help', isShown: true }, T0 + 1)
  expect(helped.nextWakeAt).toBe((Math.floor((T0 + 1) / RUNNING_FRAME_MS) + 1) * RUNNING_FRAME_MS)
  const pulse = send(openOn(S).ui, S, { type: 'show-help', isShown: true }, T0 + 1)
  expect(pulse.nextWakeAt).toBe(null)
  const closed = send(helped.ui, S, { type: 'closed' }, T0 + 2)
  expect(closed.nextWakeAt).toBe(null)
})

test('a look reads again when the note on what changed ends, and a second after the pointer leaves a note that ended', () => {
  const quiet = sessionWith({ findings: [finding('f1')] })
  const back = personHere(leftWithWork(quiet, T0), T0)
  const active = personHere(withNote(back, noteOf(T0 - AWAY_MS, { answer: ANSWER })), T0 + 1)
  const endsAt = T0 + UNREAD_NOTE_MS
  const opened = openOn(active, T0 + 2, 'overview')
  expect(readWakeAt(opened.ui, viewOf(active, opened.ui, T0 + 2), T0 + 2)).toBe(endsAt)
  const over = send(opened.ui, active, { type: 'note-pointer', isOnNote: true }, endsAt - 1)
  const held = personHere(active, endsAt + 1)
  expect(viewOf(held, over.ui, endsAt + 10_000).steps.note).not.toBeNull()
  expect(readWakeAt(over.ui, viewOf(held, over.ui, endsAt + 10_000), endsAt + 10_000)).toBeNull()
  const off = send(over.ui, held, { type: 'note-pointer', isOnNote: false }, endsAt + 20_000)
  expect(off.nextWakeAt).toBe(endsAt + 20_000 + FOLD_QUIET_MS)
})

test('a press’s error stays while the pointer rests on the note since before its time ran out, and goes a second after the pointer leaves', () => {
  const pressed = send(
    openOn(S, T0, 'overview').ui,
    S,
    { type: 'press', press: { action: 'answer', id: 'i1', option: 'Yes' }, by: 'key' },
    T0,
  )
  const failed = send(pressed.ui, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0)
  const over = { ...failed.ui, listInput: { since: T0, last: T0 + 800, isOnNote: true as const } }
  const late = T0 + SETTLED_MS + 4_000
  expect(rowErrorOf(over, 'i1', late)).toBe('Not sent.')
  expect(readWakeAt(over, viewOf(S, over, T0 + 900), T0 + 900)).toBe(T0 + SETTLED_MS)
  expect(readWakeAt(over, viewOf(S, over, late), late)).toBeNull()

  const off = { ...over, listInput: withPointerOnNote(over.listInput, false, late) }
  expect(readWakeAt(off, viewOf(S, off, late), late)).toBe(late + FOLD_QUIET_MS)
  expect(rowErrorOf(off, 'i1', late + FOLD_QUIET_MS - 1)).toBe('Not sent.')
  expect(rowErrorOf(off, 'i1', late + FOLD_QUIET_MS)).toBeNull()
})

test('a look whose note left while the pointer was on it holds no later note for that pointer', () => {
  const onStatus = send(openOn(S, T0).ui, S, { type: 'show-tab', tab: 'overview' }, T0)
  const over = send(onStatus.ui, S, { type: 'note-pointer', isOnNote: true }, T0 + 1)
  expect(over.ui.listInput?.isOnNote).toBe(true)
  expect(read(over.ui, S, T0 + 2).ui.listInput?.isOnNote).toBeUndefined()
  expect(send(over.ui, S, { type: 'closed' }, T0 + 2).ui.listInput).toBeNull()
})

test('a running-mark frame wakes the look without a read, and work that needs the view wakes both', () => {
  const frames = openOn(S, T0, 'needsYou', { ...LOOK, runningMarks: 'frames' })
  const helped = send(frames.ui, S, { type: 'show-help', isShown: true }, T0 + 1)
  expect(helped.nextWakeAt).not.toBe(null)
  expect(readWakeAt(helped.ui, viewOf(S, helped.ui, T0 + 1), T0 + 1)).toBe(null)
  const refused = send(
    openOn(S).ui,
    S,
    { type: 'press', press: { action: 'answer', id: 'i1', option: 'Yes' }, by: 'key' },
    T0,
  )
  const settled = send(refused.ui, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0 + 5)
  expect(readWakeAt(settled.ui, viewOf(S, settled.ui, T0 + 5), T0 + 5)).toBe(T0 + 5 + SETTLED_MS)
})

test('a new row’s title tint wakes a stepped look at each step and the end of its fade, and an end look only at the end', () => {
  const base = sessionWith({ findings: [finding('f1')] })
  const grown = withFindings(base, [finding('f1'), finding('f2')])
  const run = (titleTint: UiState['config']['titleTint']) => {
    const { ui } = openOn(base, T0, 'findings', { ...LOOK, titleTint })
    return read(ui, grown, T0 + 10).nextWakeAt
  }
  expect(run('steps')).toBe(T0 + 10 + NEW_HOLD_MS)
  expect(run('end')).toBe(T0 + 10 + NEW_HOLD_MS + NEW_FADE_MS)
  expect(run('self')).toBe(null)
  const { ui } = openOn(base, T0, 'findings', { ...LOOK, titleTint: 'steps' })
  const midFade = T0 + 10 + NEW_HOLD_MS + 1
  const shown = read(ui, grown, T0 + 10)
  expect(send(shown.ui, grown, { type: 'tick' }, midFade).nextWakeAt).toBe(
    T0 + 10 + NEW_HOLD_MS + NEW_FADE_MS / NEW_STEPS,
  )
})

test('a done press result wakes a stepped look until its tint has gone', () => {
  const at = T0 + 10
  const done: LastAction = { kind: 'handoff', action: 'address', text: 'Fix', at, turnsStarted: 0 }
  const base = sessionWith({ findings: [finding('f1')] })
  const { ui } = openOn(base, T0, 'findings', { ...LOOK, titleTint: 'steps' })
  const seen = read(ui, { ...base, lastActions: { f1: done } }, at)
  expect(seen.nextWakeAt).toBe(at + NEW_HOLD_MS)
  const later = read(seen.ui, { ...base, lastActions: { f1: done } }, at + NEW_HOLD_MS + NEW_FADE_MS)
  expect(later.ui.closedSeen).toEqual({})
})

test('a row’s error shows for SETTLED_MS, wakes the look when it ends, and a tick then drops it', () => {
  const { ui } = openOn(S)
  const pressed = send(ui, S, { type: 'press', press: { action: 'explain', id: 'i1' }, by: 'key' }, T0 + 10)
  const refused = send(pressed.ui, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0 + 20)
  expect(refused.nextWakeAt).toBe(T0 + 20 + SETTLED_MS)
  expect(rowErrorOf(refused.ui, 'i1', T0 + 19 + SETTLED_MS)).toBe('Not sent.')
  expect(rowErrorOf(refused.ui, 'i1', T0 + 20 + SETTLED_MS)).toBe(null)
  const ended = send(refused.ui, S, { type: 'tick' }, T0 + 20 + SETTLED_MS)
  expect(ended.ui.errors).toEqual({})
  expect(noticeOf(ended.ui, T0 + 20 + SETTLED_MS)).toBe(null)
})

test('a row’s error stays while the person uses the list as its time ends, and goes once they stop', () => {
  const { ui } = openOn(S)
  const pressed = send(ui, S, { type: 'press', press: { action: 'explain', id: 'i1' }, by: 'key' }, T0 + 10)
  const refused = send(pressed.ui, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0 + 20)
  const endsAt = T0 + 20 + SETTLED_MS
  const using = send(refused.ui, S, { type: 'list-input' }, endsAt - 10)
  const ticked = send(using.ui, S, { type: 'tick' }, endsAt)
  const quietAt = endsAt - 10 + FOLD_QUIET_MS
  expect(rowErrorOf(ticked.ui, 'i1', endsAt)).toBe('Not sent.')
  expect(ticked.nextWakeAt).toBe(quietAt)
  expect(send(ticked.ui, S, { type: 'tick' }, quietAt).ui.errors).toEqual({})
})

test('a Fix still queued when its Undo ends wakes the look once its message has waited QUEUED_AFTER_MS past when it left', () => {
  const at = T0
  const { ui } = openOn(S, at - 100)
  const sentAt = at + SETTLED_MS + 300
  const fixed = {
    ...S,
    lastActions: {
      f1: {
        kind: 'handoff' as const,
        action: 'address',
        text: 'Fix it',
        at,
        delivery: { state: 'queued' as const, message: 'Fix it', sentAt },
      },
    },
  }
  const late = sentAt + 1
  const fixListed = send(ui, fixed, { type: 'list-input' }, late - 2)
  expect(readWakeAt(fixListed.ui, viewOf(fixed, fixListed.ui, late), late)).toBe(sentAt + QUEUED_AFTER_MS)
})

test('Undo timed from the first read starts when the look first draws the closed row, and the host is told which rows it keeps', () => {
  const closed = dismissed(S, 'i1', T0)
  const late = T0 + SETTLED_MS / 2
  const firstOpen = openOn(S, T0 - 100, 'needsYou', { ...LOOK, undoClock: 'first-read' })
  const firstRead = read(firstOpen.ui, closed, late)
  expect(firstRead.ui.undoSeen).toEqual({ i1: late })
  expect(read(firstRead.ui, closed, late + 10).ui.undoSeen).toEqual({ i1: late })
  expect(holdsOf(firstRead.ui, late + SETTLED_MS - 1).undoShown).toEqual(['i1'])
  expect(holdsOf(firstRead.ui, late + SETTLED_MS).undoShown).toEqual([])
  const key = send(firstRead.ui, closed, { type: 'undo-key' }, late + 10)
  expect(key.commands[0]).toMatchObject({ kind: 'press', press: { action: 'undo', id: 'i1' } })
  const sessionLook = read(openOn(S, T0 - 100).ui, closed, late)
  expect(sessionLook.ui.undoSeen).toEqual({})
  expect(holdsOf(sessionLook.ui, late).undoShown).toBe(undefined)
})

test('on the first-read Undo clock a closed row’s fold wakes the look SETTLED_MS after its first read, not after its close', () => {
  const closed = closedByAgent(S, 'i1', T0)
  const late = T0 + SETTLED_MS / 2
  const firstRead = read(openOn(S, T0 - 100, 'needsYou', { ...LOOK, undoClock: 'first-read' }).ui, closed, late)
  expect(readWakeAt(firstRead.ui, viewOf(closed, firstRead.ui, late), late)).toBe(late + SETTLED_MS)
  const sessionLook = read(openOn(S, T0 - 100).ui, closed, late)
  expect(readWakeAt(sessionLook.ui, viewOf(closed, sessionLook.ui, late), late)).toBe(T0 + SETTLED_MS)
})

test('on the first-read Undo clock a row that waited for its Cancel before the tab showed runs out with Cancel, not after its first read', () => {
  const answered = closeItem(S.ledger, 'i1', { how: 'answered', outcome: 'Yes' }, T0)
  const held = { state: 'held', message: 'Yes', until: T0 + SETTLED_MS, by: null } as const
  const last = { kind: 'mark', action: 'answer', text: 'Yes', at: T0, delivery: held } as const
  const waiting = { ...S, ledger: answered, lastActions: { i1: last } }
  const late = T0 + SETTLED_MS / 2
  const { ui } = openOn(waiting, late, 'needsYou', { ...LOOK, undoClock: 'first-read' })
  expect(ui.undoSeen).toEqual({ i1: T0 })
  expect(readWakeAt(ui, viewOf(waiting, ui, late), late)).toBe(T0 + SETTLED_MS)
})

test('an answer that waits for the person’s next message keeps its undo key, and an Undo that fails there says so on the row', () => {
  const answered = closeItem(S.ledger, 'i1', { how: 'answered', outcome: 'Yes' }, T0)
  const held = { state: 'held', message: 'Yes', until: T0 + SETTLED_MS, by: null, waitsForMessage: true } as const
  const last = { kind: 'mark', action: 'answer', text: 'Yes', at: T0, delivery: held } as const
  const waiting = { ...S, ledger: answered, lastActions: { i1: last } }
  const late = T0 + SETTLED_MS * 3
  for (const look of [LOOK, { ...LOOK, undoClock: 'first-read' as const }]) {
    const { ui } = openOn(waiting, T0 + 10, 'needsYou', look)
    const key = send(ui, waiting, { type: 'undo-key' }, late)
    expect(key.commands[0]).toMatchObject({ kind: 'press', press: { action: 'undo', id: 'i1' } })
    const failed = send(key.ui, waiting, { type: 'press-settled', pressId: 1, outcome: REFUSED }, late + 10)
    expect(rowErrorOf(failed.ui, 'i1', late + 10)).toBe('Not sent.')
    expect(noticeOf(failed.ui, late + 10)).toBe(null)
  }
})

test('a restored look keeps drafts, folds and cursors, and drops presses, timers and held moves', () => {
  const { ui } = openOn(S)
  const drafted = send(ui, S, { type: 'edit-draft', id: 'i1', text: 'Maybe' }, T0 + 10)
  const pressed = send(drafted.ui, S, { type: 'press', press: { action: 'explain', id: 'i2' }, by: 'key' }, T0 + 20)
  const settled = send(
    pressed.ui,
    S,
    { type: 'press-settled', pressId: 1, outcome: { ...REFUSED, isDemoSent: true } },
    T0 + 25,
  )
  const pending = send(settled.ui, S, { type: 'press', press: { action: 'explain', id: 'i1' }, by: 'key' }, T0 + 30)
  const restored = restoredUi(pending.ui)
  expect(restored.pressesOut).toEqual({})
  expect(restored.demoReplies).toEqual([])
  expect(restored.drafts.i1?.text).toBe('Maybe')
  expect(restored.errors.i2?.text).toBe('Not sent.')
  expect(restored.nextPressId).toBe(3)
})

test('a restored look keeps its cursors and folds, and drops the closes and arrivals it held while the list was in use', () => {
  const { ui } = openOn(S)
  const picked = send(ui, S, { type: 'select', tab: 'needsYou', id: 'i2', by: 'key' }, T0 + 10)
  const folded = send(picked.ui, S, { type: 'status-fold', id: 'more-open-work', isOpen: true }, T0 + 11)
  const closed = closedByAgent(S, 'i2', T0 + 20)
  const restored = restoredUi(read(folded.ui, closed, T0 + 20).ui)
  expect(restored.selection.needsYou.id).toBe('i2')
  expect(restored.statusUnfolded).toEqual(['more-open-work'])
  const quiet = T0 + 11 + FOLD_QUIET_MS
  expect(send(restored, closed, { type: 'tick' }, quiet).ui.selection.needsYou.id).toBe('i2')
  const empty = sessionWith({})
  const start = openOn(empty, T0, 'findings')
  const used = send(start.ui, empty, { type: 'list-input' }, T0 + 10)
  const arrived = sessionWith({ items: [question('i1')] })
  const held = restoredUi(read(used.ui, arrived, T0 + 20).ui)
  expect(send(held, arrived, { type: 'tick' }, T0 + 10 + FOLD_QUIET_MS).ui.tab).toBe('findings')
})

test('a host keeps the shown session’s state, the most recently shown others with a draft or a sent reply, and those left within a minute', () => {
  const plain = freshUi(LOOK)
  const drafted = { ...plain, drafts: { i1: { text: 'x', since: 1 } } }
  const blank = { ...plain, drafts: { i1: { text: '  ', since: 1 } } }
  const states = Object.fromEntries(
    Array.from({ length: MAX_KEPT_UI + 2 }, (_, k) => [`s${k}`, { ui: drafted, shownAt: k }]),
  )
  const kept = keptUiStates(
    {
      ...states,
      shown: { ui: plain, shownAt: 0 },
      idle: { ui: plain, shownAt: 99 },
      blank: { ui: blank, shownAt: 98 },
      justLeft: { ui: { ...plain, leftAt: T0 + 1 }, shownAt: 0 },
      left: { ui: { ...plain, leftAt: T0 }, shownAt: 0 },
    },
    'shown',
    T0 + TAB_KEPT_MS,
  )
  expect(Object.keys(kept)).toHaveLength(MAX_KEPT_UI + 2)
  expect(kept.justLeft?.ui.leftAt).toBe(T0 + 1)
  expect(kept.left).toBe(undefined)
  expect(kept.shown?.ui).toBe(plain)
  expect(kept.idle).toBe(undefined)
  expect(kept.blank).toBe(undefined)
  expect(kept.s0).toBe(undefined)
  expect(kept[`s${MAX_KEPT_UI + 1}`]?.shownAt).toBe(MAX_KEPT_UI + 1)
})
