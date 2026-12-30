import { describe, expect } from 'claude-code/testing'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { heldAnswerReleased, noteShown, personHere, personPressed } from '../core/runtime/session-presence'
import { pruned } from '../core/runtime/session-presses'
import { lookReportedOn, withLook, withLookInput } from '../core/runtime/session-status'
import { messageTyped } from '../core/runtime/session-turns'
import { choiceId } from '../core/domain/choices'
import { readWakeAt } from '../core/view/ui-controller-clock'
import { upgradeSession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS, withPointerOnNote, type ListInput } from '../core/view/timing'
import type { AwayNote, LastAction, Session } from '../types'
import { noteOf, said, withNote } from './away-helpers'
import { LEFT, NOW, sessionOf, START, statusOf, with_ } from './steps-helpers'
import { test } from './test-with-timeout'
import { openOn } from './ui-controller-helpers'

const MINUTE = 60_000
const SYNC = said('use-now', ['m2'], 'You can upgrade without losing anything.')
const ANSWER = { sentences: [SYNC], coversTo: NOW }

const finished = () => sessionOf(statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000), statusOf(START))

function deciding(s: Session, what: string, at: number): Session {
  const { overview } = s.ledger
  if (!overview) throw new Error('no status')
  const decided = [...(overview.decided ?? []), { at, what, why: '' }]

  return { ...s, ledger: { ...s.ledger, overview: { ...overview, decided } } }
}

const returned = (note: Partial<AwayNote>) => personHere(withNote(finished(), noteOf(LEFT, note)), NOW)
const here = (): Session => {
  const s = finished()
  return { ...s, presence: { ...s.presence, lastHere: { at: NOW } } }
}

const typed = (s: Session, at: number, listInput: ListInput | null = null) =>
  messageTyped(s, at, 'Carry on', null, listInput)
const pressed = (s: Session, at: number, listInput: ListInput | null = null) => personPressed(s, at, false, listInput)
const reported = (s: Session, startedAt: number, endedAt: number, listInput: ListInput | null = null) =>
  lookReportedOn(s, { startedAt, endedAt, shown: {}, drawnWrittenAt: endedAt, listInput })

const HOSTS = [
  ['a host that sees the look', (s: Session, at: number) => withLook(s, true, at, {})],
  ['a host the look reports to', (s: Session) => heldAnswerReleased(s)],
] as const

type Look = { shownSince: number; listInput?: ListInput | null }

const noteIn = (s: Session, now: number, { shownSince, listInput = null }: Look) =>
  sessionView(s, now, SETTLED_MS, { ...NO_HOLDS, shownSince, listInput }).steps.note

function drawn(s: Session, now: number, look: Look) {
  const note = noteIn(s, now, look)
  if (note === null) return null
  const { title, foldId, isOpenAtFirst, sentences } = note

  return { title, foldId, isOpenAtFirst, sentences, decided: note.decided.map(d => d.text) }
}

for (const [host, opened] of HOSTS)
  describe(`the note under a look, in ${host}`, () => {
    test('keeps a choice made alone in place under the pointer when the person sends a message or presses a row', () => {
      const s = opened(deciding(here(), 'Photos stay out', NOW + 1), NOW + MINUTE)
      const act = NOW + 2 * MINUTE
      const look = { shownSince: NOW + MINUTE, listInput: withPointerOnNote(null, true, NOW + MINUTE) }
      const before = drawn(typed(s, NOW + MINUTE + 1), act - 1, look)
      expect(before).toMatchObject({ title: 'Decided without you', decided: ['Photos stay out.'] })

      for (const move of [typed, pressed]) {
        const once = move(typed(s, NOW + MINUTE + 1), act)
        const twice = move(once, act + MINUTE)
        expect(drawn(once, act + 1, look)).toEqual(before)
        expect(drawn(twice, act + 5 * MINUTE, look)).toEqual(before)
      }
    })

    test('turns into no other note as the person moves on from it, and none comes back later in that look', () => {
      const s = opened(deciding(returned({ answer: ANSWER }), 'Photos stay out', LEFT + 500), NOW + MINUTE)
      const act = NOW + 2 * MINUTE
      const look = { shownSince: NOW + MINUTE }
      expect(drawn(s, act - 1, look)).toMatchObject({ title: 'While you were away', decided: ['Photos stay out.'] })

      const moved = typed(s, act)
      expect(drawn(moved, act + 1, look)).toBeNull()
      expect(drawn(typed(moved, act + MINUTE), act + MINUTE + 1, look)).toBeNull()
      const over = reported(moved, NOW + MINUTE, act + MINUTE)
      expect(drawn(over, act + 2 * MINUTE, { shownSince: act + 2 * MINUTE })).toBeNull()
    })

    test('says a choice made after the person moved on, and keeps it at the next thing they do', () => {
      const s = opened(deciding(returned({ answer: ANSWER }), 'Photos stay out', LEFT + 500), NOW + MINUTE)
      const act = NOW + 2 * MINUTE
      const look = { shownSince: NOW + MINUTE }
      const later = deciding(typed(s, act), 'Sync runs hourly', act + MINUTE)
      const decided = ['Sync runs hourly.']
      expect(drawn(later, act + MINUTE + 1, look)).toMatchObject({ title: 'Decided without you', decided })
      expect(drawn(typed(later, act + 2 * MINUTE), act + 2 * MINUTE + 1, look)).toMatchObject({ decided })
    })

    test('gains no choice while it is kept, neither one seen in an earlier look nor one made since', () => {
      const early = deciding(returned({ call: null }), 'Photos stay out', NOW + 1)
      const seen = noteShown(early, NOW + 2, NOW + 2 + 2 * LOOK_MIN_MS)
      const { back } = seen.presence
      if (!back?.note) throw new Error('the return kept no note')
      const told = {
        ...seen,
        presence: { ...seen.presence, back: { ...back, read: null, note: { ...back.note, answer: ANSWER } } },
      }
      const s = opened(told, NOW + MINUTE)
      const act = NOW + 2 * MINUTE
      const look = { shownSince: NOW + MINUTE, listInput: withPointerOnNote(null, true, NOW + MINUTE) }
      const before = drawn(s, act - 1, look)
      expect(before).toMatchObject({ title: 'While you were away', decided: [] })
      const after = deciding(typed(s, act), 'Sync runs hourly', act + 1)
      expect(drawn(after, act + MINUTE, look)).toEqual(before)

      const left = { ...look, listInput: withPointerOnNote(look.listInput, false, act + MINUTE) }
      expect(drawn(after, act + MINUTE + FOLD_QUIET_MS, left)).toMatchObject({ decided: ['Sync runs hourly.'] })
    })
  })

const ENDS = [
  [HOSTS[0], (s: Session, at: number, input: ListInput) => withLook(s, false, at, {}, input)],
  [HOSTS[1], (s: Session, at: number, input: ListInput, startedAt = NOW + MINUTE) => reported(s, startedAt, at, input)],
] as const

const NOTES = [
  ['While you were away', () => deciding(returned({ answer: ANSWER }), 'Photos stay out', LEFT + 500)],
  ['Decided without you', () => deciding(here(), 'Photos stay out', NOW + 1)],
] as const

for (const [[host, opened], ended] of ENDS)
  for (const [title, noted] of NOTES)
    describe(`a choice made while the pointer holds "${title}", in ${host}`, () => {
      const act = NOW + 2 * MINUTE
      const madeAt = act + 1000
      const over = withPointerOnNote(null, true, NOW + MINUTE)
      const look = { shownSince: NOW + MINUTE, listInput: over }
      const shows = (s: Session, now: number, at: Look) =>
        drawn(s, now, at)?.decided.includes('Sync runs hourly.') === true
      const held = () => {
        const open = typed(opened(noted(), NOW + MINUTE), NOW + MINUTE + 1, over)
        return deciding(typed(open, act, over), 'Sync runs hourly', madeAt)
      }
      const nextLook = (s: Session) => ({ shownSince: act + 10 * MINUTE, s: opened(s, act + 10 * MINUTE) })

      test('moves nothing, whether it is new or replaces one the note lists', () => {
        const open = opened(noted(), NOW + MINUTE)
        const before = drawn(open, act, look)
        expect(before).toMatchObject({ title, decided: ['Photos stay out.'] })
        for (const what of ['Sync runs hourly', 'Out stay photos']) {
          const after = pruned(deciding(open, what, madeAt), madeAt)
          expect(drawn(after, madeAt + MINUTE, look)).toEqual(before)
          const left = { ...look, listInput: withPointerOnNote(over, false, madeAt + MINUTE) }
          expect(drawn(after, madeAt + MINUTE + 1, left)).toEqual(before)
          expect(drawn(after, madeAt + MINUTE + FOLD_QUIET_MS, left)?.decided).toContain(`${what}.`)
        }
      })

      test('stays out however many messages and presses come after it', () => {
        const s = held()
        const before = drawn(s, madeAt + 1, look)
        const moves = Array.from({ length: 30 }, (_, n) => madeAt + (n + 1) * 1000)
        const moved = moves.reduce((x, at) => typed(x, at, over), s)
        expect(drawn(moved, madeAt + MINUTE, look)).toEqual(before)
      })

      test('shows at the next look when this one kept it out, and only then', () => {
        const next = nextLook(ended(held(), act + 2 * MINUTE, over))
        const at = next.shownSince + MINUTE
        expect(shows(next.s, at, next)).toBe(true)
        const last = nextLook(ended(next.s, at, { since: at, last: at }))
        expect(shows(last.s, at + MINUTE, { shownSince: at + MINUTE })).toBe(false)
      })

      test('shows at the next look when the person left the app and came back with the pointer still on the note', () => {
        const back = act + 3 * MINUTE
        const again = opened(ended(held(), act + 2 * MINUTE, over), back)
        const next = nextLook(ended(again, back + MINUTE, over, back))
        expect(shows(next.s, next.shownSince + 1, next)).toBe(true)
      })

      test('does not count as seen for the moment between the pointer leaving and the look ending', () => {
        const left = withPointerOnNote(over, false, act + 2 * MINUTE)
        const next = nextLook(ended(held(), act + 2 * MINUTE + LOOK_MIN_MS - 1, left))
        expect(shows(next.s, next.shownSince + 1, next)).toBe(true)
      })

      test('shows at the next look when the session was saved and loaded in between', () => {
        const saved = withLookInput(held(), over)
        const loaded = upgradeSession(JSON.parse(JSON.stringify(saved)))
        expect(drawn(loaded, madeAt + MINUTE, look)).toEqual(drawn(saved, madeAt + MINUTE, look))
        const isSeenHere = host === HOSTS[0][0]
        const end = act + 2 * MINUTE
        const next = nextLook(isSeenHere ? withLook(loaded, false, end, {}) : ended(loaded, end, over))
        expect(shows(next.s, next.shownSince + 1, next)).toBe(true)
      })

      test('counts as seen once the note without the pointer has shown it', () => {
        const left = withPointerOnNote(over, false, act + 2 * MINUTE)
        const next = nextLook(ended(held(), act + 3 * MINUTE, left))
        expect(shows(next.s, next.shownSince + 1, next)).toBe(false)
      })

      test('still shows once the pointer leaves, after more messages and presses', () => {
        const moved = pressed(typed(held(), act + MINUTE, over), act + 2 * MINUTE, over)
        const left = withPointerOnNote(over, false, act + 3 * MINUTE)
        const now = act + 3 * MINUTE + FOLD_QUIET_MS
        expect(shows(moved, now, { ...look, listInput: left })).toBe(true)
      })
    })

test('a choice kept out of a note they read past its hour shows at the next look, whatever they used before it', () => {
  const hour = NOW + 60 * MINUTE
  const look = { shownSince: hour - 5 * MINUTE, listInput: { since: NOW + MINUTE, last: NOW + MINUTE } }
  const s = typed(returned({ answer: ANSWER }), hour - 10 * MINUTE)
  const chosen = deciding(s, 'Sync runs hourly', hour + MINUTE)
  expect(drawn(chosen, hour + 5 * MINUTE, look)).toMatchObject({ title: 'While you were away', decided: [] })

  const over = reported(chosen, look.shownSince, hour + 10 * MINUTE, look.listInput)
  const next = hour + 20 * MINUTE
  expect(drawn(over, next, { shownSince: next })).toMatchObject({ decided: ['Sync runs hourly.'] })
})

test('a look that never reports itself hides the note only until it ends', () => {
  const s = deciding(returned({ answer: ANSWER }), 'Photos stay out', LEFT + 500)
  const act = NOW + 2 * MINUTE
  const moved = typed(s, act)
  expect(drawn(moved, act + 1, { shownSince: NOW + MINUTE })).toBeNull()
  expect(drawn(moved, act + MINUTE, { shownSince: act + MINUTE })).toEqual(
    drawn(s, act - 1, { shownSince: NOW + MINUTE }),
  )
})

describe('a choice the host has counted as seen', () => {
  const s = withLook(deciding(here(), 'Photos stay out', NOW + 1), true, NOW + MINUTE, {})
  const act = NOW + 2 * MINUTE
  const after = pressed(typed(s, NOW + MINUTE + 1), act)
  const over = withPointerOnNote(null, true, NOW + MINUTE)
  const left = withPointerOnNote(over, false, act + MINUTE)

  test('leaves once the pointer has left the note, and at once with none on it', () => {
    const at = (now: number, listInput: ListInput | null) => drawn(after, now, { shownSince: NOW + MINUTE, listInput })
    expect(at(act + 1, null)).toBeNull()
    expect(at(act + MINUTE + 1, left)).not.toBeNull()
    expect(at(act + MINUTE + FOLD_QUIET_MS, left)).toBeNull()
  })

  test('wakes the look when it is due to leave', () => {
    const now = act + MINUTE + 1
    const { ui } = openOn(after, NOW + MINUTE, 'overview')
    const looking = { ...ui, listInput: left }
    const view = sessionView(after, now, SETTLED_MS, { ...NO_HOLDS, shownSince: NOW + MINUTE, listInput: left })
    expect(readWakeAt(looking, view, now)).toBe(act + MINUTE + FOLD_QUIET_MS)
  })

  test('keeps a sent reply in place under the pointer when a press counts it as seen', () => {
    const [choice] = after.ledger.overview?.decided ?? []
    if (!choice) throw new Error('no choice')
    const id = choiceId(choice)
    const last: LastAction = { kind: 'talk', action: 'type', text: 'Keep them', at: NOW + 2, reply: 'Keep them' }
    const replied = { ...typed(s, NOW + MINUTE + 1), lastActions: { [id]: last } }
    const look = { shownSince: NOW + MINUTE, listInput: over }
    const before = drawn(replied, act - 1, look)
    expect(before).not.toBeNull()
    expect(drawn(pressed(replied, act), act + 1, look)).toEqual(before)
  })
})
