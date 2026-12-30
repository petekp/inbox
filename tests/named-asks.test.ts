import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { reopenItem } from '../core/domain/ledger-close'
import type { RunningSession } from '../core/domain/named-asks'
import { closeNamedAsks, newNamedAsksLook } from '../core/runtime/close-named-asks'
import { emptySession } from '../core/view/session-files'
import type { Item, Session } from '../types'

const OWN = 'own'
const NAMING: Item = {
  id: 'd1',
  kind: 'task',
  label: null,
  ask: 'Answer Billing tab: retry how often?',
  options: [],
  rec: null,
  helps: [],
  turn: 1,
  at: 1,
  from: 'update',
}
const RETRY = { id: 'q1', kind: 'question', title: 'How often should a failed charge retry?' }
const OTHER = { id: 'q2', kind: 'question', title: 'Which logo?' }

const billing = (asks: RunningSession['asks'], settled: string[] = []): RunningSession => ({
  key: 'billing',
  names: ['Billing'],
  asks,
  settled,
})

function onSession(item: Partial<Item> = {}) {
  const empty = emptySession()
  let session: Session = { ...empty, ledger: { ...empty.ledger, items: [{ ...NAMING, ...item }] } }
  let reads = 0
  const own = {
    now: () => 5,
    read: async () => session,
    update: async (change: (s: Session) => Session) => (session = change(session)),
  }

  const reading = (sessions: RunningSession[]) => async () => {
    reads++
    return sessions
  }
  const lookForNew = newNamedAsksLook()

  return {
    check: (sessions: RunningSession[]) => closeNamedAsks(own, OWN, reading(sessions)),
    changed: (sessions: RunningSession[]) => lookForNew(own, OWN, reading(sessions)),
    undo: () => (session = { ...session, ledger: reopenItem(session.ledger, NAMING.id) }),
    reword: (ask: string) => {
      const items = session.ledger.items.map(i => ({ ...i, ask }))
      session = { ...session, ledger: { ...session.ledger, items } }
    },
    open: () => session.ledger.items.map(i => i.id),
    closed: () => session.ledger.closed.map(({ how, outcome }) => ({ how, outcome })),
    reads: () => reads,
  }
}

describe('a task that sends the person to another session', () => {
  test('closes once the one question it means is settled there', async () => {
    const s = onSession()
    await s.check([billing([RETRY, OTHER])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([OTHER], ['q1'])])
    expect(s.open()).toEqual([])
    expect(s.closed()).toEqual([{ how: 'done', outcome: 'settled in that session' }])
  })

  test('closes for a question settled within a minute of the task', async () => {
    const s = onSession()
    await s.changed([billing([RETRY])])
    await s.changed([billing([RETRY])])
    expect(s.reads()).toBe(1)
    await s.check([billing([], ['q1'])])
    expect(s.open()).toEqual([])
  })

  const HOURLY = { id: 'q3', kind: 'question', title: 'Should a failed charge retry every hour?' }

  test('waits for the question that took the place of the one it meant', async () => {
    const s = onSession()
    await s.check([billing([RETRY])])
    await s.check([billing([HOURLY], ['q1'])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([], ['q1', 'q3'])])
    expect(s.open()).toEqual([])
  })

  const CHOICES = { id: 'q4', kind: 'question', title: 'How often should a failed charge retry: hourly or daily?' }

  test('moves on when the question it meant is replaced by another', async () => {
    const s = onSession()
    await s.check([billing([RETRY])])
    await s.check([billing([HOURLY])])
    await s.check([billing([], ['q3'])])
    expect(s.open()).toEqual([])
  })

  test('moves on when the question it meant comes back with its choices', async () => {
    const s = onSession()
    await s.check([billing([RETRY])])
    await s.check([billing([])])
    await s.check([billing([CHOICES])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([], ['q4'])])
    expect(s.open()).toEqual([])
  })

  test('moves on from a question saved without its title', async () => {
    const s = onSession({ waitsFor: { session: 'billing', id: 'q1', ask: NAMING.ask } })
    await s.check([billing([CHOICES])])
    await s.check([billing([], ['q4'])])
    expect(s.open()).toEqual([])
  })

  test('waits until every question it can mean is settled', async () => {
    const s = onSession()
    const DAILY = { id: 'q5', kind: 'question', title: 'Should a failed charge retry daily?' }
    await s.check([billing([RETRY])])
    await s.check([billing([RETRY, HOURLY, DAILY])])
    await s.check([billing([HOURLY, DAILY], ['q1'])])
    await s.check([billing([DAILY], ['q1', 'q3'])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([], ['q1', 'q3', 'q5'])])
    expect(s.open()).toEqual([])
  })

  test('stays when the question was never seen open', async () => {
    const s = onSession()
    await s.check([billing([OTHER], ['q1'])])
    expect(s.open()).toEqual(['d1'])
  })

  const UNSURE: [string, RunningSession[]][] = [
    ['ended', []],
    ['has a blank summary', [billing([])]],
    ['has the answer on its way', [billing([OTHER])]],
    ['settled another question', [billing([RETRY], ['q2'])]],
    ['asks it in other words', [billing([{ id: 'q3', kind: 'question', title: 'Retry a failed charge hourly?' }])]],
    ['is another one that took its name', [{ ...billing([], ['q1']), key: 'b2' }]],
  ]
  for (const [why, sessions] of UNSURE)
    test(`stays when that session ${why}`, async () => {
      const s = onSession()
      await s.check([billing([RETRY])])
      await s.check(sessions)
      expect(s.open()).toEqual(['d1'])
    })

  const GARDEN: RunningSession = {
    ...{ key: 'garden', names: ['Garden'], settled: [] },
    asks: [{ id: 'q4', kind: 'question', title: 'Which colours for the beds?' }],
  }
  const NOT_ONE = [
    'Two questions wait in the Billing tab: the retry and the logo',
    'Billing: 5 tasks wait in its tab',
    "Answer Billing's question about retries and Garden's about colours",
    'Answer Billing tab: retry how often? Then answer Garden tab: which colours?',
  ]
  for (const ask of NOT_ONE)
    test(`waits for the person when it means more than one: ${ask}`, async () => {
      const s = onSession({ ask })
      await s.check([billing([RETRY]), GARDEN])
      await s.check([billing([], ['q1']), GARDEN])
      expect(s.open()).toEqual(['d1'])
    })

  test('forgets what it meant once its words change', async () => {
    const s = onSession()
    await s.check([billing([RETRY, OTHER])])
    s.reword('Answer Billing tab: refund whom?')
    await s.check([billing([OTHER], ['q1'])])
    expect(s.open()).toEqual(['d1'])
  })

  test('stays open after an Undo', async () => {
    const s = onSession()
    await s.check([billing([RETRY])])
    await s.check([billing([], ['q1'])])
    s.undo()
    await s.check([billing([], ['q1'])])
    expect(s.open()).toEqual(['d1'])
  })

  test('is not checked when it names no session or has a step of its own', async () => {
    const plain = onSession({ ask: 'Check the billing totals' })
    const stepped = onSession({ helps: [{ kind: 'open', path: 'https://example.com' }] })
    await plain.check([billing([RETRY])])
    await stepped.check([billing([RETRY])])
    expect([plain.reads(), stepped.reads()]).toEqual([0, 0])
  })
})
