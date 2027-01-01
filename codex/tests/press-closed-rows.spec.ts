import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyPress, withUnconfirmed } from '../../core/view/press-reducer'
import { recordItem } from '../../core/runtime/record-tool'
import { recordClose } from '../../core/runtime/tools'
import { listWaits } from '../../core/view/action-plan'
import { QUEUED_AFTER_MS, NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { firstWaiting, keptOpen, openOnArrival, rowAfterClose, type RowWait } from '../../core/view/open-row'
import { viewOf } from '../src/core'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import { drawnSettled, SETTLE_WINDOW_MS } from '../src/settle'
import { CODEX } from '../src/texts'
import { after, withItems, released } from './press-fixtures'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'

test('the tab draws a settled row while it shows the tab the row closed in, and drops it once the person switches tab', () => {
  const s = withItems()
  const dismissed = after(s, { action: 'dismiss', id: 'i1' })
  const shown = viewOf(dismissed, 2050 + SETTLED_MS + ROW_STATE_MS.leaving + 1, { ...NO_HOLDS, shownSince: 40 })
  assert.equal(shown.needsYou.questions[0]?.state.is, 'settled')
  assert.deepEqual([...drawnSettled(shown, 40)], ['i1'])
  assert.deepEqual([...drawnSettled(shown, 2060)], [])
  const switched = viewOf(dismissed, 2060, { ...NO_HOLDS, shownSince: 2060 }).needsYou
  assert.deepEqual(switched.questions, [])
  assert.deepEqual(
    dismissed.ledger.closed.map(d => d.id),
    ['i1'],
  )
})

test('the tab keeps a folded row folded when a press begins on another row after it came due, and holds a row a press begun before that still waits on', () => {
  const s = withItems()
  const dismissed = after(s, { action: 'dismiss', id: 'i1' })
  const v = viewOf(dismissed, 60, { ...NO_HOLDS, shownSince: 40 })
  assert.equal(v.needsYou.questions[0]?.state.is, 'settled')
  const seenAt = 100
  const due = seenAt + SETTLED_MS
  const seen = new Map([['i1', seenAt]])
  const drawn = (now: number, pressOutSince: number | null) => {
    const withPress = { ...v, needsYou: { ...v.needsYou, pressOutSince } }

    return [...drawnSettled(withPress, 40, new Set(), { seen, now })]
  }
  assert.deepEqual(drawn(due - 1, null), ['i1'])
  assert.deepEqual(drawn(due + 60_000, due - 1), ['i1'])
  assert.deepEqual(drawn(due + 60_000, due + 1), [])
  assert.deepEqual(drawn(due + 60_000, null), [])
  const local = (now: number, localPressSince: number | null) => [
    ...drawnSettled(v, 40, new Set(), { seen, now, localPressSince }),
  ]
  assert.deepEqual(local(due + 60_000, due - 1), ['i1'])
  assert.deepEqual(local(due + 60_000, due + 1), [])
})

test('a row Codex closes while the person types a reply stays held in place, out of the count, Discard folds it at once, its reply sends and settles it as Replied, and an unconfirmed reply keeps it held with its words', () => {
  const s = withItems()
  const closed = {
    ...s,
    ledger: recordClose(CODEX, s.ledger, { id: 'i1', reason: 'settled in chat' }, 50, {
      lastActions: {},
      turnStartedAt: null,
    }).ledger,
  }
  const held = viewOf(closed, 50 + SETTLE_WINDOW_MS + 1, { ...NO_HOLDS, replies: { i1: 40 }, drafted: ['i1'] }).needsYou
  assert.deepEqual(
    held.questions.map(r => [r.id, r.state, r.feedback, r.actions.map(a => [a.label, a.kind])]),
    [
      [
        'i1',
        { is: 'held', label: 'Closed by Codex: settled in chat · Your draft is kept', at: 50 },
        { is: 'closed', label: 'Closed by Codex: settled in chat · Your draft is kept', at: 50 },
        [
          ['Reply', 'handoff'],
          ['Discard', 'view'],
        ],
      ],
    ],
  )
  assert.equal(held.count, 1)
  assert.equal(firstWaiting(listWaits(viewOf(closed, 60, { ...NO_HOLDS, replies: { i1: 40 } })).needsYou), 'i2')
  assert.deepEqual(
    viewOf(closed, 50 + SETTLE_WINDOW_MS + 1, { ...NO_HOLDS, replies: { i1: 51 } }).needsYou.questions,
    [],
  )
  const discarded = viewOf(closed, 60, { ...NO_HOLDS, discarded: { i1: 55 } }).needsYou
  assert.deepEqual(discarded.questions, [])

  const r = applyPress(
    closed.ledger,
    undefined,
    { action: 'type', id: 'i1', text: ' Fix add.js after all ' },
    {
      now: 70,
      turnsStarted: 1,
      sessionPrs: NO_SESSION_PRS,
      comparePage: '/plugin/dist/compare-page.html',
      compareInBackground: false,
      holdMs: 1000,
    },
  )
  assert.ok(!('stale' in r))
  assert.equal(r.ledger, closed.ledger)
  assert.deepEqual(r.effects, [])
  assert.deepEqual(r.last?.delivery, {
    state: 'held',
    message: 'Re "Fix add.js or the test?": Fix add.js after all',
    until: 1070,
    by: null,
  })
  const replied = released({ ...closed, lastActions: { i1: r.last! } }, 'i1')
  assert.deepEqual(
    viewOf(replied, 70 + QUEUED_AFTER_MS, { replies: { i1: 40 }, discarded: {}, shownSince: 40, listInput: null })
      .needsYou.questions[0]?.state,
    {
      is: 'settled',
      label: 'Replied',
      at: 70,
      canUndo: false,
      offersUndo: true,
      undoLabel: 'Cancel',
      delivery: 'queued',
      closedAs: 'handled',
      keepsUndoSpace: true,
      sendsMessage: true,
      reply: 'Fix add.js after all',
    },
  )
  const later = 70 + SETTLE_WINDOW_MS
  const unconfirmed = {
    ...replied,
    lastActions: withUnconfirmed(replied.lastActions, 'Re "Fix add.js or the test?": Fix add.js after all'),
  }
  for (const now of [71, later + 1])
    assert.deepEqual(
      viewOf(unconfirmed, now, { ...NO_HOLDS, replies: { i1: 40 }, shownSince: 40 }).needsYou.questions.map(q => [
        q.state,
        q.actions.map(a => a.label),
      ]),
      [[{ is: 'held', label: '↳ Not confirmed: Fix add.js after all', at: 50 }, ['Reply', 'Discard']]],
    )
  assert.deepEqual(viewOf(unconfirmed, later + 1, { ...NO_HOLDS, discarded: { i1: 80 } }).needsYou.questions, [])
  assert.deepEqual(
    viewOf(replied, later).needsYou.questions.map(q => [q.state.is, q.state.is === 'settled' && q.state.delivery]),
    [['settled', 'queued']],
  )
})

test('a held finding’s reply sends what a reply to the open finding sends, and a row the person closed holds nothing', () => {
  const s = withItems()
  const recorded = recordItem(
    CODEX,
    s.ledger,
    { kind: 'finding', finding_kind: 'issue', title: 'No lint script', detail: 'Only tests run.' },
    10,
    TOOL_FIELDS,
  ).ledger
  const closed = recordClose(CODEX, recorded, { id: 'f3', reason: 'added one' }, 50, {
    lastActions: {},
    turnStartedAt: null,
  }).ledger
  const r = applyPress(
    closed,
    undefined,
    { action: 'type', id: 'f3', text: 'Use eslint' },
    {
      now: 70,
      turnsStarted: 1,
      sessionPrs: NO_SESSION_PRS,
      comparePage: '/plugin/dist/compare-page.html',
      compareInBackground: false,
      holdMs: 1000,
    },
  )
  assert.ok(!('stale' in r))
  assert.equal(
    r.last?.delivery?.state === 'held' && r.last.delivery.message,
    'About this finding you recorded:\nIssue: No lint script\nOnly tests run.\n\nUse eslint',
  )
  assert.deepEqual(
    viewOf({ ...s, ledger: closed }, 50 + SETTLE_WINDOW_MS + 1, {
      ...NO_HOLDS,
      replies: { f3: 40 },
    }).findings.rows.map(row => [row.id, row.state.is]),
    [['f3', 'held']],
  )

  const dismissed = after({ ...s, ledger: recorded }, { action: 'dismiss', id: 'f3' })
  assert.deepEqual(viewOf(dismissed, 50 + SETTLE_WINDOW_MS + 1, { ...NO_HOLDS, replies: { f3: 40 } }).findings.rows, [])
  const answered = after(s, { action: 'answer', id: 'i1', option: 'Fix add.js' })
  assert.deepEqual(
    viewOf(answered, 50 + SETTLE_WINDOW_MS + 1, { ...NO_HOLDS, replies: { i1: 40 } }).needsYou.questions.map(
      row => row.state.is,
    ),
    ['settled'],
  )
})

test('Codex closing an item reads as Codex in its outcome', () => {
  const r = recordClose(CODEX, withItems().ledger, { id: 'i1', reason: 'no longer applies' }, 50, {
    lastActions: {},
    turnStartedAt: null,
  })
  assert.equal(r.ledger.closed[0]?.outcome, 'closed by Codex: no longer applies')
  assert.equal(
    recordClose(CODEX, withItems().ledger, { id: 'i9', reason: 'x' }, 50, {
      lastActions: {},
      turnStartedAt: null,
    }).result.startsWith('Not closed'),
    true,
  )
  const closed = recordClose(CODEX, withItems().ledger, { id: 'i1', reason: 'a' }, 50, {
    lastActions: {},
    turnStartedAt: null,
  })
  const again = recordClose(CODEX, closed.ledger, { id: 'i1', answer: 'b' }, 60, {
    lastActions: {},
    turnStartedAt: null,
  })
  assert.equal(
    again.result,
    `Closed "${again.ledger.closed[0]?.ask}" with the user's answer, in place of your earlier reason. Name it by what it says, never by its id.`,
  )
  assert.deepEqual(
    again.ledger.closed.map(c => [c.id, c.how, c.outcome]),
    [['i1', 'answered', 'b']],
  )
})

test('after a close the next waiting row opens, else the nearest one before it, and a row that arrives above leaves the open row open', () => {
  const w = (id: string, isWaiting = true): RowWait => ({ id, isWaiting })
  assert.equal(rowAfterClose([w('i1', false), w('i2', false), w('i3')], 'i1'), 'i3')
  assert.equal(rowAfterClose([w('i1'), w('i2', false), w('i3', false)], 'i3'), 'i1')
  assert.equal(rowAfterClose([w('i1', false), w('i2', false)], 'i2'), null)
  assert.equal(rowAfterClose([w('i1')], 'i9'), null)
  assert.equal(keptOpen([w('i3'), w('i1'), w('i2')], ['i3']), 'i1')
  assert.equal(keptOpen([w('i3'), w('i1', false)], ['i3']), null)
})

test('a row the person responded to does not open by itself, and nothing opens when no other row waits', () => {
  const w = (id: string): RowWait => ({ id, isWaiting: true })
  const r = (id: string): RowWait => ({ id, isWaiting: true, hasResponse: true })
  assert.equal(rowAfterClose([w('i1'), r('i2')], 'i1'), null)
  assert.equal(rowAfterClose([w('i1'), r('i2'), w('i3')], 'i1'), 'i3')
  assert.equal(firstWaiting([r('i1'), w('i2')]), 'i2')
  assert.equal(firstWaiting([r('i1')]), null)
  assert.equal(keptOpen([r('i1'), w('i2')], ['i2']), null)
})

test('a finished row never opens a collapsed row, and a row that arrives while every row is collapsed opens', () => {
  const w = (id: string, isWaiting = true): RowWait => ({ id, isWaiting })
  const c = (id: string): RowWait => ({ id, isWaiting: true, isCollapsed: true })
  assert.equal(rowAfterClose([w('i1', false), c('i2'), w('i3')], 'i1'), 'i3')
  assert.equal(rowAfterClose([c('i1'), w('i2', false), c('i3')], 'i2'), null)
  assert.equal(firstWaiting([c('i1'), c('i2')]), null)
  assert.equal(openOnArrival([c('i1'), c('i2'), w('i3')], 'i2', ['i3']), 'i3')
  assert.equal(openOnArrival([c('i1'), w('i2'), w('i3')], 'i2', ['i3']), null)
  assert.equal(openOnArrival([c('i1'), c('i2')], 'i2', []), null)
})
