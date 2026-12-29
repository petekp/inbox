import { describe, expect } from 'claude-code/testing'
import { sharedAwayCalls } from '../hooks/mod/mod-away-shared'
import { AWAY_CALL_EVERY_MS } from '../core/domain/away-note'
import { absenceOf } from '../core/domain/presence'
import { tellAway } from '../core/runtime/away-calls'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from './away-helpers'
import { test } from './test-with-timeout'

const NOW = 1_800_000_000_000
const MIN = 60_000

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
  const open = (name: string, awayAt = NOW) => {
    let s: Session = leftWithWork(emptySession(), awayAt)
    const host = {
      now: () => clock.now,
      read: async () => s,
      update: async (change: (x: Session) => Session | Promise<Session>) => (s = await change(s)),
      inOrder: <T>(fn: () => Promise<T>) => fn(),
      ask: async () => {
        asked.push(name)
        return answer
      },
      shared: sharedAwayCalls(engine, 's1', name),
    }
    const noteNow = () => absenceOf(s, clock.now)?.note

    return {
      check: () => tellAway(host),
      outcome: () => noteNow()?.call?.outcome,
      sentences: () => noteNow()?.answer?.sentences.map(x => x.text),
      finishMore: () => {
        const o = s.ledger.overview
        if (o === null) throw new Error('the session has no Status')
        const milestones = o.milestones.map(m => ({ ...m, changedAt: clock.now, closedAt: clock.now }))
        s = { ...s, ledger: { ...s.ledger, overview: { ...o, milestones } } }
      },
    }
  }

  return { clock, asked, open, a: open('a'), b: open('b') }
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

  test('each make their own call for a different absence', async () => {
    const { asked, open, a } = twoWindows()
    await a.check()
    await open('c', NOW - MIN).check()
    expect(asked).toEqual(['a', 'c'])
  })
})
