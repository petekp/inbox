import { describe, expect } from 'claude-code/testing'
import { AWAY_CALL_LIMIT_MS } from '../core/domain/away-note'
import { UNREAD_NOTE_MS } from '../core/domain/presence'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { noteShown, personHere } from '../core/runtime/session-presence'
import { withLook } from '../core/runtime/session-status'
import { sessionView } from '../core/view/session-view'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS, withPointerOnNote, type Holds, type ListInput } from '../core/view/timing'
import type { AwayCall, AwayNote, Session } from '../types'
import { noteOf, said, withNote } from './away-helpers'
import { LEFT, NOW, sessionOf, START, statusOf, stepsOf, with_ } from './steps-helpers'
import { test } from './test-with-timeout'

const SYNC = said('use-now', ['m2'], 'You can upgrade without losing anything.')
const PHOTOS = said('next', ['m3'], 'Bringing in your photos comes next.')

const finished = () => sessionOf(statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000), statusOf(START))
const told = (note: Partial<AwayNote>, s = finished()) => withNote(s, noteOf(LEFT, note))
const call = (outcome: AwayCall['outcome'], askedAt = NOW - 1000): AwayCall => ({
  askedAt,
  turn: 2,
  isOnReturn: true,
  outcome,
})
const noteAt = (s: Session, now = NOW) => sessionView(s, now, SETTLED_MS).steps.note
const lookedAt = (s: Session, startedAt: number): Session => withLook(s, true, startedAt, {})

describe('the note of what changed while the person was away', () => {
  test('gives each sentence with the mark of its work', () => {
    const { note } = stepsOf(told({ answer: { sentences: [SYNC, PHOTOS], coversTo: NOW } }))

    expect(note).toMatchObject({ title: 'While you were away', isOpenAtFirst: true, isEmpty: false })
    expect(note?.sentences.map(x => [x.mark, x.text])).toEqual([
      ['✓', SYNC.text],
      ['○', PHOTOS.text],
    ])
    expect(note?.later).toBeNull()
  })

  test('gives a sentence on finished work that still needs a step the mark of work to come', () => {
    const s = finished()
    const { overview } = s.ledger
    if (!overview) throw new Error('no status')
    const milestones = overview.milestones.map(m => (m.id === 'm2' ? { ...m, stillNeeds: 'a fix' } : m))
    const waiting = { ...s, ledger: { ...s.ledger, overview: { ...overview, milestones } } }
    const sentences = [
      said('went-wrong', ['m2'], 'Your upgrade failed its test.'),
      said('next', ['m2'], 'Your upgrade gets a fix next.'),
    ]
    const { note } = stepsOf(told({ answer: { sentences, coversTo: NOW } }, waiting))
    expect(note?.sentences.map(x => x.mark)).toEqual(['○', '○'])
  })

  test('says that not every change is covered when work changed after the sentences were written', () => {
    const { note } = stepsOf(told({ answer: { sentences: [PHOTOS], coversTo: LEFT + 500 } }))
    expect(note?.sentences).toHaveLength(1)
    expect(note?.later).toBe('Not every change is covered here.')
  })

  test('does not look complete when a sentence was dropped', () => {
    for (const slot of ['answer', 'held'] as const) {
      const later = (answer: AwayNote['answer']) =>
        noteAt(told({ [slot]: answer }, lookedAt(finished(), NOW - 500)))?.later
      expect(later({ sentences: [SYNC], coversTo: NOW, isPartial: true })).toBe('Not every change is covered here.')
      expect(later({ sentences: [SYNC], coversTo: NOW })).toBeNull()
    }
  })

  test('drops a sentence once its work is open again', () => {
    const reopened = sessionOf(statusOf(with_({ 'Test the upgrade': 'working' }), LEFT + 1000), statusOf(START))
    const { note } = stepsOf(told({ answer: { sentences: [SYNC, PHOTOS], coversTo: NOW } }, reopened))
    expect(note?.sentences.map(x => x.text)).toEqual([PHOTOS.text])
  })

  test('says in one line that the sentences are on their way, and that they failed, with nothing to open', () => {
    const summing = [told({ call: call('running') }), lookedAt(finished(), NOW - 1000)]
    const failed = [
      told({ call: call('failed') }),
      told({ call: call('running', NOW - AWAY_CALL_LIMIT_MS) }),
      lookedAt(finished(), NOW - AWAY_CALL_LIMIT_MS),
    ]
    const nothingAnswered = { answer: { sentences: [], coversTo: LEFT + 500 }, call: call('answered') }
    const uncovered = [told({}), told(nothingAnswered), lookedAt(told(nothingAnswered), NOW - 500)]
    for (const s of summing) expect(noteAt(s)).toMatchObject({ isEmpty: true, title: 'Summing up what you missed…' })
    for (const s of failed)
      expect(noteAt(s)).toMatchObject({ isEmpty: true, title: "Couldn't sum up what you missed." })
    for (const s of uncovered) expect(noteAt(s)).toBeNull()
  })

  test('is not there when nothing changed, or when nothing that changed matters to the person', () => {
    const nothing = { sentences: [], coversTo: NOW }
    expect(stepsOf(sessionOf(statusOf(START), statusOf(START))).note).toBeNull()
    expect(stepsOf(told({ answer: nothing })).note).toBeNull()
    expect(noteAt(told({ held: nothing, call: call('answered') }, lookedAt(finished(), NOW - 500)))).toBeNull()
  })

  test('marks the steps that changed while it shows, and none without it', () => {
    const marked = (s: Session) => stepsOf(s).steps.filter(x => x.changedAwayAt !== null).length
    expect(marked(told({ answer: { sentences: [SYNC], coversTo: NOW } }))).toBeGreaterThan(0)
    expect(marked(told({ answer: { sentences: [], coversTo: NOW } }))).toBe(0)
  })

  test('keeps sentences that arrive under a look folded until the next look, and counts as read only then', () => {
    const back = personHere(told({ call: call('running', NOW + 1) }), NOW)
    const absence = back.presence.back
    if (!absence?.note) throw new Error('the return kept no note')
    const held = { sentences: [SYNC], coversTo: NOW }
    const note = { ...absence.note, call: call('answered', NOW + 1), held }
    const arrived = { ...back, presence: { ...back.presence, back: { ...absence, note } } }
    expect(noteAt(arrived, NOW + 2)).toMatchObject({ isOpenAtFirst: false, isEmpty: false })

    const looked = noteShown(arrived, NOW, NOW + LOOK_MIN_MS)
    expect(noteAt(looked, NOW + LOOK_MIN_MS)).toMatchObject({ isOpenAtFirst: true })
    const read = noteShown(looked, NOW + LOOK_MIN_MS, NOW + 2 * LOOK_MIN_MS)
    expect(noteAt(read, NOW + 2 * LOOK_MIN_MS)).toMatchObject({ isOpenAtFirst: false })
    expect(noteAt(read, NOW + 2 * LOOK_MIN_MS)?.sentences.map(x => x.text)).toEqual([SYNC.text])
  })

  test('leaves at a message sent under a look its host has not heard of, once that look had told it all', () => {
    const minute = 60_000
    const answer = { sentences: [SYNC], coversTo: NOW }
    const titleAfter = (note: Partial<AwayNote>, holds: Pick<Holds, 'shownSince' | 'timesAway'>) => {
      const s = personHere(personHere(told(note), NOW), NOW + 10 * minute)
      return sessionView(s, NOW + 10 * minute + 1, SETTLED_MS, { ...NO_HOLDS, ...holds }).steps.note?.title ?? null
    }
    const away = [{ from: NOW + minute, to: NOW + 10 * minute - LOOK_MIN_MS + 1 }]
    const answeredAt = (endedAt: number) => ({ answer, call: { ...call('answered', NOW + 1), endedAt } })
    expect(titleAfter({ answer }, { shownSince: NOW })).toBeNull()
    expect(titleAfter(answeredAt(NOW + minute), { shownSince: NOW })).toBeNull()
    expect(titleAfter(answeredAt(NOW + 10 * minute - 1000), { shownSince: NOW })).toBe('While you were away')
    expect(titleAfter({ answer }, { shownSince: NOW + 9 * minute, timesAway: away })).toBe('While you were away')
    expect(titleAfter({ answer }, { shownSince: null })).toBe('While you were away')
    expect(titleAfter({ call: call('running', NOW + 10 * minute) }, { shownSince: NOW })).not.toBeNull()
  })

  test('keeps the sentences a person read while away when a later change has none of its own', () => {
    const answer = { sentences: [SYNC], coversTo: LEFT + 2000 }
    const early = { answer, call: call('answered', NOW - 60_000), seenTo: LEFT + 2000 }
    const o = finished().ledger.overview
    if (!o) throw new Error('no status')
    const milestones = o.milestones.map(m => (m.id === 'm3' ? { ...m, changedAt: NOW - 1000 } : m))
    const s = finished()
    const changed = { ...s, ledger: { ...s.ledger, overview: { ...o, milestones } } }
    const { note, steps } = sessionView(personHere(told(early, changed), NOW), NOW + 1, SETTLED_MS).steps
    expect(note).toMatchObject({ title: 'While you were away', later: 'Not every change is covered here.' })
    expect(note?.sentences.map(x => x.text)).toEqual([SYNC.text])
    expect(steps.filter(x => x.changedAwayAt !== null)).toHaveLength(1)
  })

  test('stays under a pointer that rests on it when it ends, and leaves once the pointer does', () => {
    const seenAt = NOW + LOOK_MIN_MS
    const back = personHere(told({ answer: { sentences: [SYNC], coversTo: NOW } }), NOW)
    const ended = personHere(noteShown(back, NOW, seenAt), seenAt + 1000)
    const titleWith = (listInput: ListInput | null, now: number, shownSince = NOW) =>
      sessionView(ended, now, SETTLED_MS, { ...NO_HOLDS, shownSince, listInput }).steps.note?.title ?? null
    const over = withPointerOnNote(null, true, seenAt)
    const left = withPointerOnNote(over, false, seenAt + 60_000)
    expect(titleWith(over, seenAt + 50_000)).toBe('While you were away')
    expect(titleWith(left, seenAt + 60_000)).toBe('While you were away')
    expect(titleWith(left, seenAt + 60_000 + FOLD_QUIET_MS)).toBeNull()
    expect(titleWith(null, seenAt + 1001)).toBeNull()
    expect(titleWith(withPointerOnNote(null, true, seenAt + 2000), seenAt + 2001)).toBeNull()
    expect(titleWith(over, seenAt + 50_000, seenAt + 40_000)).toBeNull()
  })

  test('keeps the form it had when it ended while a pointer rests on it, open or folded', () => {
    const seenAt = NOW + LOOK_MIN_MS
    const endedAt = seenAt + 1000
    const visit = personHere(told({ answer: { sentences: [SYNC], coversTo: NOW } }), NOW)
    const { overview } = visit.ledger
    if (!overview) throw new Error('no status')
    const decided = [{ at: NOW + 1, what: 'Photos stay out', why: '' }]
    const back = { ...visit, ledger: { ...visit.ledger, overview: { ...overview, decided } } }
    const listInput = withPointerOnNote(null, true, NOW + 1)
    const drawn = (s: Session, now: number) => {
      const { note } = sessionView(s, now, SETTLED_MS, { ...NO_HOLDS, shownSince: NOW, listInput }).steps
      if (note === null) return null
      const { foldId, isOpenAtFirst, sentences } = note
      return { foldId, isOpenAtFirst, sentences, decided: note.decided.map(d => d.text) }
    }
    const readBefore = noteShown(visit, NOW, seenAt)
    const ends: [Session, Session][] = [
      [back, personHere(noteShown(back, NOW, endedAt), endedAt)],
      [back, personHere(back, endedAt)],
      [readBefore, personHere(readBefore, endedAt)],
    ]
    for (const [before, after] of ends) {
      expect(drawn(before, endedAt - 1)).not.toBeNull()
      expect(drawn(after, endedAt + 60_000)).toEqual(drawn(before, endedAt - 1))
    }
    expect(drawn(back, endedAt)?.isOpenAtFirst).toBe(true)
    expect(drawn(readBefore, endedAt)?.isOpenAtFirst).toBe(false)
  })

  test('stays past its hour for a person who is reading it, until they do something', () => {
    const visit = personHere(told({ answer: { sentences: [SYNC], coversTo: NOW } }), NOW)
    const active = personHere(visit, NOW + 60_000)
    const hourOn = NOW + UNREAD_NOTE_MS
    const openedAt = hourOn - 2000
    const noteIn = (s: Session, now: number) =>
      sessionView(s, now, SETTLED_MS, { ...NO_HOLDS, shownSince: openedAt }).steps.note
    expect(noteIn(active, hourOn + 60_000)).not.toBeNull()
    expect(noteIn(personHere(active, hourOn + 61_000), hourOn + 61_001)).toBeNull()

    const reported = noteShown(active, openedAt, hourOn + 60_000)
    expect(noteAt(reported, hourOn + 60_001)).toBeNull()
    expect(noteAt(reported, hourOn + 2 * UNREAD_NOTE_MS)).toBeNull()
  })

  test('stays through a return under a look that showed no sentence for the newest change', () => {
    const openedAt = NOW - 60_000
    const returned = (coversTo: number) => {
      const s = personHere(told({ answer: { sentences: [SYNC], coversTo } }), NOW)
      return sessionView(s, NOW + 1, SETTLED_MS, { ...NO_HOLDS, shownSince: openedAt }).steps.note
    }
    expect(returned(LEFT + 500)).not.toBeNull()
    expect(returned(NOW)).toBeNull()
  })

  test('says that the sentences failed until the person who read that does something else', () => {
    const seenAt = NOW + LOOK_MIN_MS
    const lookedAfter = (outcome: AwayCall['outcome']) =>
      noteShown(personHere(told({ call: call(outcome) }), NOW), NOW, seenAt)
    const failed = lookedAfter('failed')
    expect(noteAt(failed, seenAt)?.title).toMatch(/^Couldn't sum up/)
    expect(noteAt(personHere(failed, seenAt + 1), seenAt + 2)).toBeNull()
    expect(noteAt(lookedAfter('running'), seenAt)?.title).toMatch(/^Summing up/)
  })
})
