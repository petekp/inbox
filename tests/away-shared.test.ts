import { describe, expect } from 'claude-code/testing'
import { sharedAwayCalls } from '../hooks/mod/mod-away-shared'
import { AWAY_CALL_EVERY_MS } from '../core/domain/away-note'
import { absenceOf } from '../core/domain/presence'
import { tellAway } from '../core/runtime/away-calls'
import { personHere } from '../core/runtime/session-presence'
import { withLook } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import type { Milestone, Session } from '../types'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from './away-helpers'
import { test } from './test-with-timeout'

const NOW = 1_800_000_000_000
const MIN = 60_000
const LATER = 'Not every change is covered here.'

function sharedStore() {
  const kept = new Map<string, { value: unknown; version: number }>()
  const read = (key: string) => kept.get(key) ?? { value: undefined, version: 0 }
  const get = async (key: string) => read(key)
  const set = async (key: string, value: unknown, ifVersion: number) => {
    const { version } = read(key)
    if (version !== ifVersion) return { isSet: false }
    kept.set(key, { value: structuredClone(value), version: version + 1 })

    return { isSet: true }
  }

  return {
    store: {
      get: async (key: string) => read(key).value,
      set: async (key: string, value: unknown) => void (await set(key, value, read(key).version)),
      delete: async (key: string) => void kept.delete(key),
      keys: async () => [...kept.keys()],
      versions: async () => ({ get, set }),
    },
    sleep: async () => undefined,
    log: () => undefined,
  }
}

function twoWindows(answer: string | null = AWAY_ANSWER) {
  const clock = { now: NOW }
  const engine = sharedStore()
  const asked: string[] = []
  const answers: Record<string, string> = {}
  const open = (name: string, awayAt = NOW) => {
    let s: Session = leftWithWork(emptySession(), awayAt)
    const host = {
      now: () => clock.now,
      read: async () => s,
      update: async (change: (x: Session) => Session | Promise<Session>) => (s = await change(s)),
      inOrder: <T>(fn: () => Promise<T>) => fn(),
      ask: async () => {
        asked.push(name)
        return answers[name] ?? answer
      },
      shared: sharedAwayCalls(engine, 's1', name),
    }
    const noteNow = () => absenceOf(s, clock.now)?.note

    return {
      check: () => tellAway(host),
      outcome: () => noteNow()?.call?.outcome,
      sentences: () => noteNow()?.answer?.sentences.map(x => x.text),
      note: () => sessionView(s, clock.now, SETTLED_MS).steps.note,
      look: () => void (s = withLook(s, true, clock.now, {})),
      act: () => void (s = personHere(s, clock.now)),
      leave: () => void (s = withLook(s, false, clock.now, {})),
      hold: (work: Pick<Milestone, 'id' | 'name'> & Partial<Milestone>) => {
        const o = s.ledger.overview
        const [first] = o?.milestones ?? []
        if (!o || !first) throw new Error('the session has no finished step')
        const others = o.milestones.filter(m => m.id !== work.id)
        const overview = { ...o, milestones: [...others, { ...first, text: 'photos import', ...work }] }
        s = { ...s, ledger: { ...s.ledger, overview } }
      },
      finishMore: () => {
        const o = s.ledger.overview
        if (o === null) throw new Error('the session has no Status')
        const milestones = o.milestones.map(m => ({ ...m, changedAt: clock.now, closedAt: clock.now }))
        s = { ...s, ledger: { ...s.ledger, overview: { ...o, milestones } } }
      },
    }
  }

  return { clock, asked, answers, engine, open, a: open('a'), b: open('b') }
}

describe('two windows on one session', () => {
  test('make one call between them, and both show what it wrote', async () => {
    const { clock, asked, a, b } = twoWindows()
    await Promise.all([a.check(), b.check()])
    expect(asked).toHaveLength(1)
    clock.now += MIN
    await Promise.all([a.check(), b.check()])
    expect(asked).toHaveLength(1)
    expect([a.sentences(), b.sentences()]).toEqual([[AWAY_TEXT], [AWAY_TEXT]])
  })

  test('make one call between them when it fails', async () => {
    const { clock, asked, a, b } = twoWindows(null)
    await a.check()
    clock.now += MIN
    await b.check()
    expect(asked).toEqual(['a'])
    expect(b.outcome()).toBe('failed')
  })

  test('share the one call an hour, whichever window has the new work', async () => {
    const { clock, asked, a, b } = twoWindows()
    await a.check()
    clock.now += 2 * MIN
    b.finishMore()
    await b.check()
    expect(asked).toEqual(['a'])
    clock.now = NOW + AWAY_CALL_EVERY_MS
    await b.check()
    expect(asked).toEqual(['a', 'b'])
  })

  test('say that not every change is covered where a window has work the other lacked, until it writes its own', async () => {
    const { clock, asked, answers, a, b } = twoWindows()
    answers.b = `${AWAY_ANSWER}\nUSE | m2 | You can import photos.`
    b.hold({ id: 'm2', name: 'Photo import' })
    await a.check()
    clock.now += MIN
    await b.check()
    expect(asked).toEqual(['a'])
    expect([a.note()?.later, b.note()?.later]).toEqual([null, LATER])
    expect(b.sentences()).toEqual([AWAY_TEXT])

    for (let hour = 1; hour <= 3; hour++) {
      clock.now += AWAY_CALL_EVERY_MS
      await a.check()
      await b.check()
    }
    expect(asked).toEqual(['a'])

    b.look()
    await b.check()
    expect(asked).toEqual(['a', 'b'])
    clock.now += MIN
    await b.check()
    await a.check()
    expect(asked).toEqual(['a', 'b'])
  })

  test('make a call of its own on the return when the other window made the one for it first', async () => {
    const { clock, asked, a, b } = twoWindows()
    b.hold({ id: 'm2', name: 'Photo import' })
    clock.now += MIN
    a.look()
    await a.check()
    clock.now += 10 * MIN
    b.look()
    await b.check()
    await b.check()
    await a.check()
    expect(asked).toEqual(['a', 'b'])
  })

  test('do not tell again what the person read here before the other window wrote', async () => {
    const { clock, asked, a, b } = twoWindows()
    b.hold({ id: 'm2', name: 'Photo import' })
    await b.check()
    b.look()
    clock.now += MIN
    b.leave()
    clock.now += AWAY_CALL_EVERY_MS
    for (const window of [a, b]) window.hold({ id: 'm3', name: 'Photo sort', changedAt: clock.now })
    await a.check()
    await b.check()
    expect(asked).toEqual(['b', 'a'])

    b.look()
    clock.now += MIN
    b.leave()
    b.act()
    b.look()
    await b.check()
    expect(asked).toEqual(['b', 'a'])
    expect(b.note()).toBeNull()
  })

  test('agree on what is covered when the call could not read all of their work', async () => {
    const { a, b } = twoWindows()
    for (const window of [a, b])
      for (let n = 2; n < 90; n++) window.hold({ id: `m${n}`, name: `Photo import for album number ${n}` })
    await a.check()
    await b.check()
    expect([a.note()?.later, b.note()?.later]).toEqual([null, null])
  })

  test('count work as covered only when the call read the same of it, by its name in each window', async () => {
    const later = async (inA: Partial<Milestone> | null, inB: Partial<Milestone>) => {
      const { a, b } = twoWindows()
      if (inA) a.hold({ id: 'm2', name: 'Photo import', ...inA })
      b.hold({ id: 'm7', name: 'Photo import', ...inB })
      await a.check()
      await b.check()
      return b.note()?.later
    }
    const open = { status: 'working' as const, closedAt: null }
    const waits = { stillNeeds: 'the next install' }

    expect(await later({}, {})).toBeNull()
    expect(await later({}, open)).toBe(LATER)
    expect(await later({}, waits)).toBe(LATER)
    expect(await later({}, { text: 'photos import, albums left' })).toBe(LATER)
    expect(await later(open, {})).toBe(LATER)
    expect(await later(waits, {})).toBe(LATER)
    expect(await later({ name: 'Photo export' }, {})).toBe(LATER)
    expect(await later(null, { changedAt: 1, closedAt: 1 })).toBeNull()
  })

  test('show no sentence of an answer that does not say which work it is about, as an earlier build wrote it', async () => {
    type Shared = Record<string, { written: { read?: { id?: string }[] } }>
    const forget: ((written: { read?: { id?: string }[] }) => void)[] = [
      written => delete written.read,
      written => written.read?.forEach(work => delete work.id),
    ]
    for (const change of forget) {
      const { clock, asked, engine, a, b } = twoWindows()
      await a.check()
      const calls = (await engine.store.get('away:calls')) as Shared
      if (calls.s1) change(calls.s1.written)
      await engine.store.set('away:calls', calls)
      await b.check()
      expect(b.sentences()).toEqual([])
      clock.now += MIN
      b.look()
      await b.check()
      expect(asked).toEqual(['a', 'b'])
      expect(b.note()?.sentences.map(x => x.text)).toEqual([AWAY_TEXT])
    }
  })

  test('show a sentence only of their own work of that name, whatever id it has', async () => {
    const photos = 'You can import photos.'
    const shownIn = async (line: string, inA: Partial<Milestone>, ...inB: (Partial<Milestone> & { id: string })[]) => {
      const { a, b } = twoWindows(line)
      a.hold({ id: 'm2', name: 'Photo import', ...inA })
      for (const work of inB) b.hold({ name: 'Photo import', ...work })
      await a.check()
      await b.check()
      expect(a.sentences()).toHaveLength(1)
      return { shown: b.note()?.sentences.map(x => x.text) ?? [], later: b.note()?.later }
    }
    const open = { status: 'working' as const, closedAt: null }
    const waits = { stillNeeds: 'the next install' }
    const use = `USE | m2 | ${photos}`

    expect(await shownIn(use, {}, { id: 'm7' })).toEqual({ shown: [photos], later: null })
    expect(await shownIn(use, {}, { id: 'm7' }, { id: 'm2', name: 'Dark theme' })).toEqual({
      shown: [photos],
      later: LATER,
    })
    expect((await shownIn(use, {}, { id: 'm2', name: 'Photo export' })).shown).toEqual([])
    expect((await shownIn(use, {}, { id: 'm7', ...waits }, { id: 'm2', name: 'Dark theme' })).shown).toEqual([])
    expect((await shownIn(use, {}, { id: 'm7', ...open })).shown).toEqual([])

    const next = 'Photo import comes with the next install.'
    const line = `NEXT | m2 | ${next}`
    expect((await shownIn(line, waits, { id: 'm7', ...waits })).shown).toEqual([next])
    expect((await shownIn(line, waits, { id: 'm7', ...open })).shown).toEqual([])
    expect((await shownIn(line, waits, { id: 'm7' })).shown).toEqual([])
    const review = { stillNeeds: 'a privacy review' }
    expect((await shownIn(line, waits, { id: 'm7', ...review })).shown).toEqual([])
    const queued = { status: 'queued' as const, closedAt: null }
    expect((await shownIn(line, queued, { id: 'm7', ...open })).shown).toEqual([])
    const both = [{ id: 'm7' }, { id: 'm8', ...open }]
    expect(await shownIn(use, {}, ...both)).toEqual({ shown: [photos], later: LATER })
    const wrong = 'WRONG | m2 | Photo import loses the date of each picture.'
    expect((await shownIn(wrong, open, { id: 'm7', ...waits })).shown).toEqual([])
  })

  test('leave out what another window wrote of a version that their own work does not name', async () => {
    const { a, b } = twoWindows('USE | m2 | You can import photos in 2.4.1.')
    a.hold({ id: 'm2', name: 'Photo import', text: 'photos import in 2.4.1' })
    b.hold({ id: 'm2', name: 'Photo import', text: 'photos import in 2.4.0' })
    await a.check()
    await b.check()
    expect(a.sentences()).toHaveLength(1)
    expect(b.sentences()).toEqual([])
  })

  test('keep their own sentences when another window fails to write new ones and shares those it took', async () => {
    const { clock, asked, answers, open, a, b } = twoWindows('USE | m1, m2 | You can import photos and work offline.')
    const c = open('c')
    a.hold({ id: 'm2', name: 'Photo import' })
    b.hold({ id: 'm3', name: 'Photo export' })
    c.hold({ id: 'm9', name: 'Photo import' })
    await a.check()
    await b.check()
    const wrote = a.sentences()
    expect([wrote?.length, b.sentences()]).toEqual([1, []])
    answers.b = 'no answer'
    clock.now += MIN
    b.look()
    await b.check()
    expect(asked).toEqual(['a', 'b'])
    clock.now = NOW + 2 * AWAY_CALL_EVERY_MS
    for (const window of [a, c]) window.finishMore()
    await a.check()
    expect(a.sentences()).toEqual(wrote)
  })

  test('make their own call on the return when both have the Status open and the other window wrote of its own work', async () => {
    const { clock, asked, answers, a, b } = twoWindows('USE | m2 | You can import photos.')
    answers.b = 'USE | m3 | You can sort photos.'
    clock.now += MIN
    for (const window of [a, b]) window.look()
    a.hold({ id: 'm2', name: 'Photo import', changedAt: clock.now })
    b.hold({ id: 'm3', name: 'Photo sort', changedAt: clock.now })
    clock.now += MIN
    await a.check()
    await b.check()
    for (let n = 0; n < 3; n++) {
      clock.now += MIN
      await a.check()
      await b.check()
    }
    expect(asked).toEqual(['a', 'b'])
    for (const window of [a, b]) window.leave()
    expect([a.sentences(), b.sentences()]).toEqual([['You can import photos.'], ['You can sort photos.']])
  })

  test('make a call of its own on a later return, whoever made the one for an earlier return', async () => {
    const returnsToB = async (isReadInB: boolean) => {
      const { clock, asked, a, b } = twoWindows()
      const first = isReadInB ? b : a
      clock.now += MIN
      first.look()
      await first.check()
      await a.check()
      await b.check()
      clock.now += MIN
      first.leave()
      clock.now += AWAY_CALL_EVERY_MS
      a.hold({ id: 'm2', name: 'Photo import', changedAt: clock.now })
      b.hold({ id: 'm3', name: 'Photo sort', changedAt: clock.now })
      await a.check()
      await b.check()
      clock.now += 10 * MIN
      b.look()
      await b.check()
      return asked
    }
    expect(await returnsToB(false)).toEqual(['a', 'a', 'b'])
    expect(await returnsToB(true)).toEqual(['b', 'a', 'b'])
  })

  test('make one call each for the return, then share the one an hour, while both stay open and their work differs', async () => {
    const { clock, asked, a, b } = twoWindows()
    clock.now += MIN
    for (const window of [a, b]) window.look()
    for (let minute = 0; minute < 10 * 60; minute += 5) {
      clock.now += 5 * MIN
      a.hold({ id: 'm2', name: 'Photo import', changedAt: clock.now })
      b.hold({ id: 'm3', name: 'Photo sort', changedAt: clock.now })
      await a.check()
      await b.check()
    }
    expect(asked.slice(0, 2)).toEqual(['a', 'b'])
    expect(asked.length).toBeLessThanOrEqual(12)
  })

  test('keep what they wrote of work that a newer answer of another window did not read', async () => {
    const { clock, answers, a, b } = twoWindows('USE | m2 | You can import photos.')
    answers.a = 'NOTHING'
    b.hold({ id: 'm2', name: 'Photo import' })
    await b.check()
    clock.now += AWAY_CALL_EVERY_MS
    for (const window of [a, b]) window.hold({ id: 'm3', name: 'Photo sort', changedAt: clock.now })
    await a.check()
    await b.check()
    expect(b.note()?.sentences.map(x => x.text)).toEqual(['You can import photos.'])
    expect(b.note()?.later).toBeNull()
  })

  test('each make their own call for a different absence', async () => {
    const { asked, open, a } = twoWindows()
    await a.check()
    await open('c', NOW - MIN).check()
    expect(asked).toEqual(['a', 'c'])
  })
})
