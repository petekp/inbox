import { describe, expect } from 'claude-code/testing'
import { AWAY_CALL_EVERY_MS, AWAY_CALL_LIMIT_MS } from '../core/domain/away-note'
import { absenceOf, AWAY_MS } from '../core/domain/presence'
import { claimedAwayCall, tellAway } from '../core/runtime/away-calls'
import { orderedKeys } from '../core/runtime/session-host'
import { personHere, withReplyKept } from '../core/runtime/session-presence'
import { withLook } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import type { Milestone, RemoteViewerRecord, Session, SessionStatus } from '../types'
import { statusOf } from './steps-helpers'
import { test } from './test-with-timeout'

const T0 = 1_800_000_000_000
const MIN = 60_000
const VIEWER: RemoteViewerRecord = {
  generation: 1,
  sequence: 1,
  expiresAt: 0,
  released: false,
  replies: {},
  shownRows: {},
  shownSince: null,
  tab: 'overview',
  listActiveAt: null,
}
const ANSWER = 'USE | m1 | Offline edits are kept.'

const overview = (at: number, status: Milestone['status'] = 'done'): SessionStatus => {
  const o = statusOf([['Offline sync', status]], at)

  return { ...o, milestones: o.milestones.map(m => ({ ...m, text: 'edits made offline are kept' })) }
}

function session(answers: (string | null)[] = [ANSWER], lastHere: number | null = T0) {
  const clock = { now: T0 }
  const start = statusOf([])
  const asked: string[] = []
  const lines = orderedKeys()
  const looks: number[] = []
  const empty: Session = emptySession()
  let s: Session = { ...empty, ledger: { ...empty.ledger, overview: start } }
  s = { ...s, presence: { ...s.presence, turnsStarted: 1 } }
  if (lastHere === null) s = { ...s, presence: { ...s.presence, launchedAt: T0 } }
  else s = { ...s, presence: { ...s.presence, lastHere: { at: lastHere } } }
  const host = {
    now: () => clock.now,
    read: async () => s,
    update: async (change: (x: Session) => Session | Promise<Session>) => (s = await change(s)),
    inOrder: <T>(fn: () => Promise<T>) => lines.run('s', fn),
    viewers: {
      read: async () =>
        Object.fromEntries(
          looks.map((shownSince, n) => [`v${n}`, { ...VIEWER, shownSince, expiresAt: clock.now + MIN }]),
        ),
    },
    ask: async (prompt: string) => {
      asked.push(prompt)
      const answer = answers[asked.length - 1]
      return answer === undefined ? ANSWER : answer
    },
  }
  const check = async (at: number) => {
    clock.now = at
    await tellAway(host)
    return asked.length
  }
  const change = (at: number) => {
    s = {
      ...s,
      ledger: { ...s.ledger, overview: overview(at) },
      presence: { ...s.presence, turnsStarted: s.presence.turnsStarted + 1 },
    }
  }

  return {
    host,
    clock,
    asked,
    looks,
    check,
    change,
    now: () => s,
    set: (fn: (x: Session) => Session) => void (s = fn(s)),
  }
}

describe('while the person is away', () => {
  test('no call runs before four hours, and one runs then', async () => {
    const x = session()
    x.change(T0 + MIN)
    expect(await x.check(T0 + AWAY_MS - 1)).toBe(0)
    expect(await x.check(T0 + AWAY_MS)).toBe(1)
    expect(absenceOf(x.now(), x.clock.now)?.note?.answer?.sentences).toHaveLength(1)
    expect(await x.check(T0 + AWAY_MS + 5 * AWAY_CALL_EVERY_MS)).toBe(1)
  })

  test('at most one call runs an hour, and a change inside the hour gets its call once the hour is over', async () => {
    const x = session()
    x.change(T0 + MIN)
    await x.check(T0 + AWAY_MS)
    x.change(T0 + AWAY_MS + MIN)
    expect(await x.check(T0 + AWAY_MS + 2 * MIN)).toBe(1)
    expect(await x.check(T0 + AWAY_MS + AWAY_CALL_EVERY_MS - 1)).toBe(1)
    expect(await x.check(T0 + AWAY_MS + AWAY_CALL_EVERY_MS)).toBe(2)
  })

  test('no call runs when nothing changed, while a turn runs, or before its reply was read', async () => {
    const x = session()
    expect(await x.check(T0 + AWAY_MS)).toBe(0)
    x.change(T0 + MIN)
    x.set(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
    expect(await x.check(T0 + AWAY_MS)).toBe(0)
    x.set(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false, isUpdating: true } }))
    expect(await x.check(T0 + AWAY_MS)).toBe(0)
  })

  test('two checks at once make one call', async () => {
    const x = session()
    x.change(T0 + MIN)
    x.clock.now = T0 + AWAY_MS
    await Promise.all([tellAway(x.host), tellAway(x.host)])
    expect(x.asked).toHaveLength(1)
  })
})

describe('when the person comes back', () => {
  test('no call runs when the sentences cover every change', async () => {
    const x = session()
    x.change(T0 + MIN)
    await x.check(T0 + AWAY_MS)
    const back = T0 + AWAY_MS + 10 * MIN
    x.set(s => personHere(s, back))
    expect(await x.check(back)).toBe(1)
    expect(x.now().presence.back?.note?.answer?.sentences).toHaveLength(1)
  })

  test('one call runs for changes with no sentence, even inside the hour, and its answer waits only while the Status is open', async () => {
    for (const [isOpenHere, isOpenInHerdr] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const x = session()
      x.change(T0 + MIN)
      await x.check(T0 + AWAY_MS)
      x.change(T0 + AWAY_MS + MIN)
      const back = T0 + AWAY_MS + 10 * MIN
      x.set(s => personHere(s, back))
      if (isOpenHere) x.set(s => withLook(s, true, back, {}))
      if (isOpenInHerdr) x.looks.push(back)
      expect(await x.check(back)).toBe(2)
      const note = x.now().presence.back?.note
      const isWaiting = isOpenHere || isOpenInHerdr
      expect(isWaiting ? note?.held?.coversTo : note?.answer?.coversTo).toBe(back)
      expect(await x.check(back + AWAY_CALL_EVERY_MS)).toBe(2)
    }
  })

  test('a call made just before they open the Status does not change what they are reading', async () => {
    const x = session()
    x.change(T0 + MIN)
    const opened = T0 + AWAY_MS + MIN
    x.host.ask = async () => {
      x.clock.now = opened
      x.set(s => withLook(s, true, opened, {}))
      return ANSWER
    }
    await x.check(T0 + AWAY_MS)
    const note = absenceOf(x.now(), opened)?.note
    expect(note?.answer).toBeNull()
    expect(note?.held?.sentences).toHaveLength(1)
  })

  test('a pane left open all night shows the sentences as they come', async () => {
    const x = session()
    x.set(s => withLook(s, true, T0 + 1, {}))
    x.change(T0 + MIN)
    x.set(s => withLook(s, true, T0 + 1, {}))
    await x.check(T0 + AWAY_MS)
    expect(absenceOf(x.now(), x.clock.now)?.note?.answer?.sentences).toHaveLength(1)
  })

  test('more looks within the hour after a return make no more calls, whether the first one failed or not', async () => {
    for (const first of [ANSWER, null]) {
      const x = session([first])
      x.change(T0 + MIN)
      const back = T0 + AWAY_MS + 10 * MIN
      x.looks.push(back)
      expect(await x.check(back)).toBe(1)
      for (let n = 1; n < 6; n++) {
        const at = back + n * 10 * MIN
        x.change(at)
        x.looks.splice(0, 1, at)
        expect(await x.check(at)).toBe(1)
      }
      const nextHour = back + AWAY_CALL_EVERY_MS
      x.looks.splice(0, 1, nextHour)
      expect(await x.check(nextHour)).toBe(2)
    }
  })

  test('a return call that failed is not tried again for looks alone, and is after a later turn', async () => {
    const x = session([null])
    x.change(T0 + MIN)
    const back = T0 + AWAY_MS + 10 * MIN
    for (let n = 0; n < 4; n++) {
      const at = back + n * AWAY_CALL_EVERY_MS
      x.looks.splice(0, 1, at)
      expect(await x.check(at)).toBe(1)
    }
    const later = back + 4 * AWAY_CALL_EVERY_MS
    x.change(later)
    x.looks.splice(0, 1, later)
    expect(await x.check(later)).toBe(2)
  })

  test('opening the Status counts as coming back, in the app and in Herdr', async () => {
    const back = T0 + AWAY_MS + 10 * MIN
    for (const isInHerdr of [true, false]) {
      const x = session()
      x.change(T0 + MIN)
      await x.check(T0 + AWAY_MS)
      x.change(T0 + AWAY_MS + MIN)
      if (isInHerdr) x.looks.push(back)
      else x.set(s => withLook(s, true, back, {}))
      expect(await x.check(back)).toBe(2)
    }
  })

  test('within four hours no call runs, and what was kept of the replies is gone', async () => {
    const x = session()
    x.change(T0 + MIN)
    x.set(s => withReplyKept(null, s, { reply: 'Sync is fixed.' }, T0 + MIN))
    expect(x.now().presence.awayNote?.pieces).toEqual([{ at: T0 + MIN, text: 'Sync is fixed.' }])
    x.set(s => personHere(s, T0 + AWAY_MS - 1))
    expect(await x.check(T0 + AWAY_MS)).toBe(0)
    expect(x.now().presence.awayNote).toBeUndefined()
  })
})

test('a session nobody typed or pressed in makes no call until someone opens it', async () => {
  const x = session([ANSWER], null)
  x.change(T0 + MIN)
  expect(await x.check(T0 + 3 * AWAY_MS)).toBe(0)
  x.set(s => withLook(s, true, T0 + 3 * AWAY_MS, {}))
  expect(await x.check(T0 + 3 * AWAY_MS)).toBe(1)
})

test('a failed call keeps the sentences it has and is tried again after the next turn', async () => {
  for (const failure of [null, 'Sync works now.', 'USE | m9 | Billing is faster.']) {
    const x = session([ANSWER, failure])
    x.change(T0 + MIN)
    await x.check(T0 + AWAY_MS)
    x.change(T0 + AWAY_MS + MIN)
    const failedAt = T0 + AWAY_MS + AWAY_CALL_EVERY_MS
    expect(await x.check(failedAt)).toBe(2)
    const note = absenceOf(x.now(), failedAt)?.note
    expect(note?.call?.outcome).toBe('failed')
    expect(note?.answer?.sentences).toHaveLength(1)
    expect(await x.check(failedAt + AWAY_CALL_EVERY_MS)).toBe(2)
    x.change(failedAt + MIN)
    expect(await x.check(failedAt + AWAY_CALL_EVERY_MS)).toBe(3)
  }
})

test('an answer is partial when it dropped what went wrong or what still needs something, and no other sentence tells of it', async () => {
  const answers = [
    [['WRONG | m2 | Version 9.9 loses your photos.'], true],
    [['WRONG | m9 | Your photos get lost.'], true],
    [['NEXT | m9 | Your photos come next.'], true],
    [['Went wrong | m2 | Version 9.9 loses your photos.'], true],
    [['WRONG | m1 | Offline edits get lost.'], true],
    [['NEXT | m2,m9 | Your photos come next.'], true],
    [['USE | m1,m2 | You can import photos and edit offline.'], true],
    [['WRONG | m2 | Version 9.9 loses your photos.', 'NEXT | m2 | The photo import comes next.'], undefined],
    [['WRONG | m2 | Version 9.9 loses your photos.', 'NEXT | m3,m2 | Dark theme comes next.'], true],
    [
      ['NEXT | m3 | Dark theme comes next.', 'NEXT | m3 | Dark theme is still to do.', 'WRONG | m2 | Photos get lost.'],
      true,
    ],
    [['USE | m1 | Version 9.9 keeps offline edits.'], undefined],
  ] as const
  for (const [lines, isPartial] of answers) {
    const x = session([[ANSWER, ...lines].join('\n')])
    x.change(T0 + MIN)
    const open = statusOf(
      [
        ['Photo import', 'working'],
        ['Dark theme', 'working'],
      ],
      T0 + MIN,
    ).milestones.map((m, i) => ({ ...m, id: `m${i + 2}` }))
    x.set(s => {
      const o = overview(T0 + MIN)
      return { ...s, ledger: { ...s.ledger, overview: { ...o, milestones: [...o.milestones, ...open] } } }
    })
    await x.check(T0 + AWAY_MS)
    expect(absenceOf(x.now(), x.clock.now)?.note?.answer?.isPartial).toBe(isPartial)
    expect(await x.check(T0 + 2 * AWAY_MS)).toBe(1)
  }
})

test('a call whose process ended stops counting as running', () => {
  const x = session()
  x.change(T0 + MIN)
  const at = T0 + AWAY_MS
  const claimed = claimedAwayCall(x.now(), at)
  expect(claimedAwayCall(claimed, at + 1)).toBe(claimed)
  const back = personHere(claimed, at + AWAY_CALL_LIMIT_MS)
  expect(claimedAwayCall(back, at + AWAY_CALL_LIMIT_MS)).not.toBe(back)
})

test('a reply is kept only when it finished or changed work, at most twelve of them, each cut', () => {
  const x = session()
  x.set(s => withReplyKept(s.ledger.overview, s, { reply: 'Nothing moved.' }, T0 + 1))
  expect(x.now().presence.awayNote).toBeUndefined()
  for (let n = 1; n <= 20; n++) {
    const before = x.now().ledger.overview
    x.change(T0 + n * MIN)
    x.set(s => withReplyKept(before, s, { reply: `Reply ${n}. ${'x'.repeat(2000)}` }, T0 + n * MIN))
  }
  const pieces = x.now().presence.awayNote?.pieces ?? []
  expect(pieces).toHaveLength(12)
  expect(pieces.at(-1)?.text).toMatch(/^Reply 20\./)
  expect(Math.max(...pieces.map(p => p.text.length))).toBeLessThanOrEqual(500)
})
