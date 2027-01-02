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

  test('count work as covered only when the call read it as far on, by its name in each window', async () => {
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
    expect(await later({}, open)).toBeNull()
    expect(await later({}, waits)).toBeNull()
    expect(await later(open, {})).toBe(LATER)
    expect(await later(waits, {})).toBe(LATER)
    expect(await later({ name: 'Photo export' }, {})).toBe(LATER)
    expect(await later(null, { changedAt: 1, closedAt: 1 })).toBeNull()
  })

  test('take an answer that does not say what it read, as an earlier build wrote it, as covering every change', async () => {
    const { engine, a, b } = twoWindows()
    b.hold({ id: 'm2', name: 'Photo import' })
    await a.check()
    const calls = (await engine.store.get('away:calls')) as Record<string, { written: { read?: unknown } }>
    delete calls.s1?.written.read
    await engine.store.set('away:calls', calls)
    await b.check()
    expect(b.sentences()).toEqual([AWAY_TEXT])
    expect(b.note()?.later).toBeNull()
  })

  test('each make their own call for a different absence', async () => {
    const { asked, open, a } = twoWindows()
    await a.check()
    await open('c', NOW - MIN).check()
    expect(asked).toEqual(['a', 'c'])
  })
})
