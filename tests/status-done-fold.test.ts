import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { DONE_FOLD_PAGE, earlierId, unfoldedRows } from '../core/view/status-folds'
import { statusSelected } from '../core/view/status-keys'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import { freshUi } from '../core/view/ui-controller-types'
import type { StatusRow } from '../core/view/status-page'
import type { SessionStatus } from '../types'
import { MIN, after, page } from './status-helpers'
import { LOOK, send, sessionWith, T0 } from './ui-controller-helpers'
import { longDoneFold } from './view-contract-sessions'

const NOW = 1_000 * MIN

function finished(count: number): SessionStatus {
  const names = Array.from({ length: count }, (_, n) => `NEW: working | Task ${n + 1} | started`)
  let o = after(null, names.join('\n'), MIN)
  for (let n = 1; n <= count; n++) o = after(o, `DONE: s${n} | shipped`, (10 + n) * MIN)
  const at = (20 + count) * MIN

  const seen = o && lookEnded(lookStarted(o, at), at + LOOK_MIN_MS, 'all')
  if (!seen) throw new Error('no Status')

  return seen
}

const doneFoldOf = (rows: StatusRow[]) => {
  const fold = rows.find(r => r.kind === 'done-fold')
  if (fold?.kind !== 'done-fold') throw new Error('no done fold')

  return fold
}

const openFold = (o: SessionStatus, presses: number) => {
  const rows = page(o, NOW).rows
  const fold = doneFoldOf(rows)
  const shown = unfoldedRows(
    rows,
    id => id === fold.id,
    () => false,
    () => presses,
  )

  return shown.slice(shown.indexOf(fold) + 1)
}

const names = (rows: StatusRow[]) =>
  rows.map(r => (r.kind === 'subject' || r.kind === 'child' ? r.name : r.kind === 'counts' ? r.id : r.text))

test('an open done fold lists its newest 30 finished rows, newest first, then a Show earlier line that adds 30 per press and names the rest', () => {
  const o = finished(66)

  const first = openFold(o, 0)
  expect(first).toHaveLength(DONE_FOLD_PAGE + 1)
  expect(names(first).slice(0, 2)).toEqual(['Task 66', 'Task 65'])
  expect(names(first).at(-1)).toBe('Show 30 earlier')

  const second = openFold(o, 1)
  expect(names(second).slice(-2)).toEqual(['Task 7', 'Show 6 earlier'])

  const all = openFold(o, 2)
  expect(all).toHaveLength(66)
  expect(names(all).at(-1)).toBe('Task 1')
  expect(all.some(r => r.kind === 'earlier')).toBe(false)
})

test('a done fold of 30 or fewer rows lists them all with no Show earlier line', () => {
  const shown = openFold(finished(30), 0)

  expect(shown).toHaveLength(30)
  expect(shown.some(r => r.kind === 'earlier')).toBe(false)
})

test('finished subjects and finished delegates share one list in the order they finished', () => {
  const review = {
    ref: 'review',
    kind: 'delegate' as const,
    name: 'Review',
    startedAt: 11 * MIN,
    endedAt: null,
    lastActivityAt: 12 * MIN + 30_000,
    delegateState: 'finished' as const,
  }
  const o = withChild(finished(3), review, NOW)

  expect(names(openFold(o, 0))).toEqual(['Task 3', 'Review', 'Task 2', 'Task 1'])
})

test('opening a done fold again forgets its Show earlier presses, so it lists the newest 30', () => {
  const s = sessionWith({})
  const step = (ui: ReturnType<typeof freshUi>, event: Parameters<typeof send>[2]) => send(ui, s, event, T0).ui
  const opened = step(freshUi(LOOK, 'overview'), { type: 'status-fold', id: 'done', isOpen: true })
  const pressed = step(step(opened, { type: 'status-earlier', id: 'done' }), { type: 'status-earlier', id: 'done' })
  expect(pressed.statusEarlier).toEqual({ done: 2 })

  const shut = step(pressed, { type: 'status-fold', id: 'done', isOpen: false })
  expect(shut.statusEarlier).toEqual({ done: 2 })
  const reopened = step(shut, { type: 'status-fold', id: 'done', isOpen: true })
  expect(reopened.statusEarlier).toEqual({})
})

test('after the last Show earlier press the selection moves to its fold, not back to the top of the page', () => {
  const statusPage = sessionView(longDoneFold(NOW, 'Claude'), NOW, SETTLED_MS).statusPage
  const fold = doneFoldOf(statusPage.rows)
  const selected = statusSelected(
    statusPage,
    earlierId(fold.id),
    id => id === fold.id,
    () => false,
    () => 1,
  )

  expect(selected?.id).toBe(fold.id)
})
