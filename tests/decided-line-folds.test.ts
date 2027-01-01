import { expect } from 'claude-code/testing'
import { choiceId } from '../core/domain/choices'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { DECIDED_ID, isDecidedOpen } from '../core/view/decided-line'
import type { UiState } from '../core/view/ui-controller-types'
import type { Session } from '../types'
import { NOW, sessionOf, START, statusOf } from './steps-helpers'
import { test } from './test-with-timeout'
import { openOn, read, send, viewOf } from './ui-controller-helpers'

const PHOTOS = { at: NOW - 3000, what: 'Photos stay out', why: 'They slowed the fade' }
const SYNC = { at: NOW - 2000, what: 'Sync runs hourly', why: '' }
const ICONS = { at: NOW - 1000, what: 'Icons stay flat', why: '' }

type Choice = typeof PHOTOS

const choosing = (...decided: Choice[]): Session => sessionOf({ ...statusOf(START), decided })

function openIn(s: Session, ui: UiState, now = NOW): string[] {
  const line = viewOf(s, ui, now).steps.decided
  const isUnfolded = (id: string) => ui.statusUnfolded.includes(id)
  if (line === null || !isDecidedOpen(line, isUnfolded)) return []

  return [DECIDED_ID, ...line.choices.filter(c => isDecidedOpen(c, isUnfolded)).map(c => c.text)]
}

const pressing = (s: Session, ui: UiState, id: string, now = NOW): UiState => {
  const line = viewOf(s, ui, now).steps.decided
  const fold = [line, ...(line?.choices ?? [])].find(f => f?.id === id)
  if (!fold) throw new Error(`no line ${id}`)

  return send(ui, s, { type: 'status-fold', id: fold.foldId, isOpen: null }, now).ui
}

const onStatus = (s: Session) => openOn(s, NOW, 'overview').ui

const listed = (run: ReturnType<typeof read>) => run.commands.flatMap(c => (c.kind === 'choices-listed' ? [c.ids] : []))

test('the line starts shut, and one choice under it is open at a time', () => {
  const s = choosing(PHOTOS, SYNC)
  const shut = onStatus(s)
  expect(openIn(s, shut)).toEqual([])

  const open = pressing(s, shut, DECIDED_ID)
  expect(openIn(s, open)).toEqual([DECIDED_ID])
  const first = pressing(s, open, choiceId(PHOTOS))
  expect(openIn(s, first)).toEqual([DECIDED_ID, 'Photos stay out'])
  const other = pressing(s, first, choiceId(SYNC))
  expect(openIn(s, other)).toEqual([DECIDED_ID, 'Sync runs hourly'])
  expect(openIn(s, pressing(s, other, choiceId(SYNC)))).toEqual([DECIDED_ID])
  expect(openIn(s, pressing(s, other, DECIDED_ID))).toEqual([])
})

test('a choice with unsent words stays open beside another the person opens, and the line can still fold', () => {
  const s = choosing(PHOTOS, SYNC)
  const typing = send(onStatus(s), s, { type: 'open-field', id: choiceId(PHOTOS) }, NOW).ui
  const drafted = send(typing, s, { type: 'edit-draft', id: choiceId(PHOTOS), text: 'Keep' }, NOW).ui
  const both = pressing(s, drafted, choiceId(SYNC))
  expect(openIn(s, both)).toEqual([DECIDED_ID, 'Sync runs hourly', 'Photos stay out'])

  const folded = pressing(s, both, DECIDED_ID)
  expect(openIn(s, folded)).toEqual([])
  expect(folded.drafts[choiceId(PHOTOS)]?.text).toBe('Keep')
})

test('the host hears once of each choice the open list showed for long enough, and of none the shut line counts', () => {
  const s = choosing(PHOTOS, SYNC)
  const shut = onStatus(s)
  expect(listed(read(shut, s, NOW + 10 * LOOK_MIN_MS))).toEqual([])

  const open = pressing(s, shut, DECIDED_ID)
  expect(listed(read(open, s, NOW + LOOK_MIN_MS - 1))).toEqual([])
  const due = read(open, s, NOW + LOOK_MIN_MS)
  expect(listed(due).map(ids => ids.toSorted())).toEqual([[choiceId(PHOTOS), choiceId(SYNC)].toSorted()])
  expect(listed(read(due.ui, s, NOW + 2 * LOOK_MIN_MS))).toEqual([])

  const more = choosing(PHOTOS, SYNC, ICONS)
  const arrived = read(due.ui, more, NOW + 2 * LOOK_MIN_MS)
  expect(listed(read(arrived.ui, more, NOW + 3 * LOOK_MIN_MS))).toEqual([[choiceId(ICONS)]])
})

test('time on another tab counts for no choice', () => {
  const s = choosing(PHOTOS)
  const open = pressing(s, onStatus(s), DECIDED_ID)
  const elsewhere = send(open, s, { type: 'show-tab', tab: 'needsYou' }, NOW + LOOK_MIN_MS - 1).ui
  const back = send(elsewhere, s, { type: 'show-tab', tab: 'overview' }, NOW + 9 * LOOK_MIN_MS).ui
  expect(listed(read(back, s, NOW + 9 * LOOK_MIN_MS + 1))).toEqual([])
  expect(listed(read(back, s, NOW + 10 * LOOK_MIN_MS))).toEqual([[choiceId(PHOTOS)]])
})

test('choices that come after the ones the line was opened to wait behind it', () => {
  const s = choosing(PHOTOS)
  const open = read(pressing(s, onStatus(s), DECIDED_ID), s, NOW + 1).ui
  expect(openIn(choosing(PHOTOS, SYNC), read(open, choosing(PHOTOS, SYNC), NOW + 2).ui)).toEqual([DECIDED_ID])

  const later = choosing(SYNC)
  expect(openIn(later, read(open, later, NOW + 2).ui)).toEqual([])
  const gone = read(open, choosing(), NOW + 2).ui
  expect(openIn(later, read(gone, later, NOW + 3).ui)).toEqual([])
})

test('opening every fold opens the line and none of its choices, and folding every one shuts them', () => {
  const s = choosing(PHOTOS, SYNC)
  const shut = onStatus(s)
  const opened = send(shut, s, { type: 'fold-all', isOpening: true }, NOW).ui
  expect(openIn(s, opened)).toEqual([DECIDED_ID])

  const both = pressing(s, opened, choiceId(PHOTOS))
  const folded = send(both, s, { type: 'fold-all', isOpening: false }, NOW).ui
  expect(openIn(s, folded)).toEqual([])
  expect(openIn(s, pressing(s, folded, DECIDED_ID))).toEqual([DECIDED_ID])
})
