import { describe, expect } from 'claude-code/testing'
import { CHOICE_KEPT_MS, choiceId } from '../core/domain/choices'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { DECIDED_KEPT } from '../core/domain/status-limits'
import { choicesListed, heldAnswerReleased, personPressed } from '../core/runtime/session-presence'
import { pruned } from '../core/runtime/session-presses'
import { lookReportedOn, withLook } from '../core/runtime/session-status'
import { messageTyped } from '../core/runtime/session-turns'
import { upgradeSession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS, withPointerOnNote, type ListInput } from '../core/view/timing'
import { readWakeAt } from '../core/view/ui-controller-clock'
import type { LastAction, Session } from '../types'
import { LEFT, NOW, sessionOf, START, statusOf, with_ } from './steps-helpers'
import { test } from './test-with-timeout'
import { openOn } from './ui-controller-helpers'

const MINUTE = 60_000
const PHOTOS = { at: NOW + 1, what: 'Photos stay out', why: 'They slowed the fade' }
const SYNC = { at: NOW + 2, what: 'Sync runs hourly', why: '' }

type Choice = typeof PHOTOS

const here = (): Session => {
  const s = sessionOf(statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000), statusOf(START))

  return { ...s, presence: { ...s.presence, lastHere: { at: NOW } } }
}

function deciding(s: Session, ...choices: Choice[]): Session {
  const { overview } = s.ledger
  if (!overview) throw new Error('no status')
  const decided = [...(overview.decided ?? []), ...choices]

  return { ...s, ledger: { ...s.ledger, overview: { ...overview, decided } } }
}

const typed = (s: Session, at: number, listInput: ListInput | null = null) =>
  messageTyped(s, at, 'Carry on', null, listInput)
const pressed = (s: Session, at: number, listInput: ListInput | null = null) => personPressed(s, at, false, listInput)
const listing = (s: Session, ...choices: Choice[]) => choicesListed(s, choices.map(choiceId))
const reloaded = (s: Session) => upgradeSession(JSON.parse(JSON.stringify(s)))

type Look = { shownSince: number; listInput?: ListInput | null }

const lineIn = (s: Session, now: number, { shownSince, listInput = null }: Look) =>
  sessionView(s, now, SETTLED_MS, { ...NO_HOLDS, shownSince, listInput }).steps.decided

const textsIn = (s: Session, now: number, look: Look = { shownSince: now }) =>
  lineIn(s, now, look)?.choices.map(c => c.text) ?? []

type Ended = (s: Session, at: number, startedAt: number, listInput?: ListInput | null) => Session

const HOSTS: [string, (s: Session, at: number) => Session, Ended][] = [
  [
    'a host that sees the look',
    (s, at) => withLook(s, true, at, {}),
    (s, at, _startedAt, listInput = null) => withLook(s, false, at, {}, listInput),
  ],
  [
    'a host the look reports to',
    s => heldAnswerReleased(s),
    (s, endedAt, startedAt, listInput = null) =>
      lookReportedOn(s, { startedAt, endedAt, shown: {}, drawnWrittenAt: endedAt, listInput }),
  ],
]

test('the line counts the choices, lists the newest first, and starts shut with each of them', () => {
  const line = lineIn(deciding(here(), PHOTOS, SYNC), NOW + MINUTE, { shownSince: NOW + MINUTE })
  expect(line).toMatchObject({
    text: '2 decided without you',
    isOpenAtFirst: false,
    choices: [
      { text: 'Sync runs hourly', why: null, isOpenAtFirst: false },
      { text: 'Photos stay out', why: 'They slowed the fade.', isOpenAtFirst: false },
    ],
  })
  expect(lineIn(deciding(here(), PHOTOS), NOW + MINUTE, { shownSince: NOW })?.text).toBe('1 decided without you')
  expect(lineIn(here(), NOW + MINUTE, { shownSince: NOW })).toBeNull()
})

for (const [host, opened, ended] of HOSTS)
  describe(`the choices after a look, in ${host}`, () => {
    const from = NOW + MINUTE
    const to = NOW + 2 * MINUTE
    const looked = (s: Session, start = from, end = to) => ended(opened(s, start), end, start)

    test('a choice that was listed leaves, and one only the line counted stays until a day after the look', () => {
      const s = looked(listing(deciding(here(), PHOTOS, SYNC), PHOTOS))
      for (const saved of [s, reloaded(s)]) {
        expect(textsIn(saved, to + 1)).toEqual(['Sync runs hourly'])
        expect(textsIn(saved, to + CHOICE_KEPT_MS - 1)).toEqual(['Sync runs hourly'])
        expect(textsIn(saved, to + CHOICE_KEPT_MS)).toEqual([])
      }
    })

    test('a later look starts no second day', () => {
      const first = looked(deciding(here(), PHOTOS))
      const again = looked(first, to + 60 * MINUTE, to + 61 * MINUTE)
      expect(textsIn(again, to + CHOICE_KEPT_MS)).toEqual([])
    })

    test('a choice nobody looked at stays for good', () => {
      expect(textsIn(reloaded(deciding(here(), PHOTOS)), NOW + 5 * CHOICE_KEPT_MS)).toEqual(['Photos stay out'])
    })

    test('a glimpse of the line starts no day, and neither does a look that ends as a choice arrives', () => {
      const glimpsed = looked(deciding(here(), PHOTOS), from, from + LOOK_MIN_MS - 1)
      const arrived = looked(deciding(here(), { ...PHOTOS, at: to - 1 }))
      for (const s of [glimpsed, arrived]) expect(textsIn(s, to + 2 * CHOICE_KEPT_MS)).toEqual(['Photos stay out'])
    })

    test('a choice made after the ones the person read stays', () => {
      const s = looked(listing(deciding(here(), PHOTOS), PHOTOS))
      const later = { ...SYNC, at: to + MINUTE }
      expect(textsIn(reloaded(deciding(s, later)), to + 2 * MINUTE)).toEqual(['Sync runs hourly'])
    })

    test('a choice that comes while the person uses the page waits, and then shows', () => {
      const over = withPointerOnNote(null, true, from)
      const madeAt = to + 1000
      const look = { shownSince: from, listInput: over }
      const open = opened(deciding(here(), PHOTOS), from)
      const s = pruned(deciding(open, { ...SYNC, at: madeAt }), madeAt)
      const moved = pressed(typed(s, madeAt + 1000, over), madeAt + 2000, over)
      const before = lineIn(open, to, look)
      expect(lineIn(moved, madeAt + MINUTE, look)).toMatchObject({ text: before?.text, choices: before?.choices })

      const left = withPointerOnNote(over, false, madeAt + MINUTE)
      expect(textsIn(s, madeAt + MINUTE + FOLD_QUIET_MS, { ...look, listInput: left })).toEqual([
        'Sync runs hourly',
        'Photos stay out',
      ])
      const unseen = ended(s, madeAt + 2 * MINUTE, from, over)
      expect(textsIn(unseen, madeAt + 2 * MINUTE + CHOICE_KEPT_MS)).toEqual(['Sync runs hourly'])
    })
  })

describe('a choice the person has read, under the look that showed it', () => {
  const from = NOW + MINUTE
  const act = NOW + 2 * MINUTE
  const s = withLook(listing(deciding(here(), PHOTOS), PHOTOS), true, from, {})
  const over = withPointerOnNote(null, true, from)
  const left = withPointerOnNote(over, false, act + MINUTE)
  const after = pressed(typed(s, from + 1), act)

  test('leaves at once as they do something else, or once they stop using the page', () => {
    const at = (now: number, listInput: ListInput | null) => textsIn(after, now, { shownSince: from, listInput })
    expect(at(act + 1, null)).toEqual([])
    expect(at(act + MINUTE + 1, left)).toEqual(['Photos stay out'])
    expect(at(act + MINUTE + FOLD_QUIET_MS, left)).toEqual([])
  })

  test('wakes the look when it is due to leave', () => {
    const now = act + MINUTE + 1
    const { ui } = openOn(after, from, 'overview')
    const view = sessionView(after, now, SETTLED_MS, { ...NO_HOLDS, shownSince: from, listInput: left })
    expect(readWakeAt({ ...ui, listInput: left }, view, now)).toBe(act + MINUTE + FOLD_QUIET_MS)
  })

  test('keeps a sent reply in place under the pointer when a press counts it as seen', () => {
    const last: LastAction = { kind: 'talk', action: 'type', text: 'Keep them', at: NOW + 2, reply: 'Keep them' }
    const replied = { ...typed(s, from + 1), lastActions: { [choiceId(PHOTOS)]: last } }
    const look = { shownSince: from, listInput: over }
    const before = lineIn(replied, act - 1, look)
    expect(before).not.toBeNull()
    expect(lineIn(pressed(replied, act), act + 1, look)).toEqual(before)
  })
})

test('the page wakes as the day of a choice ends', () => {
  const to = NOW + 2 * MINUTE
  const s = withLook(withLook(deciding(here(), PHOTOS), true, NOW + MINUTE, {}), false, to, {})
  const { ui, nextWakeAt } = openOn(s, to + MINUTE, 'overview')
  expect(ui.statusUnfolded).toEqual([])
  expect(nextWakeAt).toBe(to + CHOICE_KEPT_MS)
})

test('a Status an older build saved keeps its choices, those it counted as seen stay gone, and damaged marks are dropped', () => {
  const s = deciding(here(), PHOTOS, SYNC)
  const { overview } = s.ledger
  if (!overview) throw new Error('no status')
  const decided = [PHOTOS, { ...SYNC, wasListed: 'yes', lineSeenAt: 'soon' }]
  const saved = { ...s, ledger: { ...s.ledger, overview: { ...overview, decided, decidedSeenAt: PHOTOS.at } } }
  const opened = upgradeSession(JSON.parse(JSON.stringify(saved)))
  expect(opened.ledger.overview?.decided).toEqual([PHOTOS, SYNC])
  expect(textsIn(opened, NOW + MINUTE)).toEqual(['Sync runs hourly'])
})

for (const [host, start, end] of HOSTS) {
  test(`a choice a later one turned around stays gone once the person read the later one, in ${host}`, () => {
    const on = { at: NOW + 1, what: 'Sync runs on, not off', why: '' }
    const off = { at: NOW + 2, what: 'Sync runs off, not on', why: '' }
    const s = deciding(here(), on, off)
    expect(textsIn(s, NOW + MINUTE)).toEqual(['Sync runs off, not on'])
    const read = end(listing(start(s, NOW + MINUTE), off), NOW + 2 * MINUTE, NOW + MINUTE)

    expect(lineIn(read, NOW + 3 * MINUTE, { shownSince: NOW + 3 * MINUTE })).toBeNull()
  })

  test(`a look starts the last day only of the choices the line counted, in ${host}`, () => {
    const names = Array.from({ length: DECIDED_KEPT + 2 }, (_, n) => `Choice${n} kept`)
    const s = deciding(here(), ...names.map((what, n) => ({ at: NOW + n + 1, what, why: '' })))
    const looked = end(start(s, NOW + MINUTE), NOW + 2 * MINUTE, NOW + MINUTE)
    const started = (looked.ledger.overview?.decided ?? []).filter(d => d.lineSeenAt !== undefined)

    expect(started.map(d => d.what)).toEqual(names.slice(2))
  })
}
