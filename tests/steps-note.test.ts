import { describe, expect } from 'claude-code/testing'
import { AWAY_CALL_LIMIT_MS } from '../core/domain/away-note'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { noteShown, personHere } from '../core/runtime/session-presence'
import { withLook } from '../core/runtime/session-status'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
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

    expect(note).toMatchObject({ title: expect.stringMatching(/^Since /), isOpenAtFirst: true, isEmpty: false })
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
    for (const s of summing)
      expect(noteAt(s)).toMatchObject({
        isEmpty: true,
        title: expect.stringMatching(/^Summing up what changed since /),
      })
    for (const s of failed)
      expect(noteAt(s)).toMatchObject({
        isEmpty: true,
        title: expect.stringMatching(/^Couldn't sum up what changed since /),
      })
    for (const s of uncovered)
      expect(noteAt(s)).toMatchObject({
        isEmpty: true,
        title: expect.stringMatching(/^What changed since .* isn't covered yet\.$/),
      })
  })

  test('says that nothing matters only when no work changed after that answer', () => {
    const looked = (coversTo: number) =>
      noteAt(told({ held: { sentences: [], coversTo }, call: call('answered') }, lookedAt(finished(), NOW - 500)))
        ?.title
    expect(looked(NOW)).toMatch(/^Nothing you need to know since /)
    expect(looked(LEFT + 500)).toMatch(/isn't covered yet\.$/)
  })

  test('is not there when nothing changed, or when nothing that changed matters to the person', () => {
    expect(stepsOf(sessionOf(statusOf(START), statusOf(START))).note).toBeNull()
    expect(stepsOf(told({ answer: { sentences: [], coversTo: NOW } })).note).toBeNull()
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

  test('leaves once a look has shown that the sentences failed, and stays while they are being written', () => {
    const lookedAfter = (outcome: AwayCall['outcome']) =>
      noteShown(personHere(told({ call: call(outcome) }), NOW), NOW, NOW + LOOK_MIN_MS)
    expect(noteAt(lookedAfter('failed'), NOW + LOOK_MIN_MS)).toBeNull()
    expect(noteAt(lookedAfter('running'), NOW + LOOK_MIN_MS)?.title).toMatch(/^Summing up/)
  })
})
