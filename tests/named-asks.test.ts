import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { reopenItem } from '../core/domain/ledger-close'
import type { RunningSession } from '../core/domain/named-asks'
import { closeNamedAsks } from '../core/runtime/close-named-asks'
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

const billing = (asks: RunningSession['asks'], more: Partial<RunningSession> = {}): RunningSession => ({
  key: 'billing',
  names: ['Billing'],
  asks,
  pending: asks.map(({ id }) => id),
  ...more,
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

  return {
    check: (sessions: RunningSession[]) =>
      closeNamedAsks(own, OWN, async () => {
        reads++
        return sessions
      }),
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
  test('closes once the ask it means was seen open there and is answered', async () => {
    const s = onSession()
    await s.check([billing([RETRY, OTHER])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([OTHER])])
    expect(s.open()).toEqual([])
    expect(s.closed()).toEqual([{ how: 'done', outcome: 'answered in that session' }])
  })

  test('stays when the ask was never seen open', async () => {
    const s = onSession()
    await s.check([billing([OTHER])])
    expect(s.open()).toEqual(['d1'])
  })

  const UNSURE: [string, RunningSession[]][] = [
    ['ended', []],
    ['may have ended', [billing([], { mayHaveEnded: true })]],
    ['shares its name with another', [billing([]), { key: 'b2', names: ['Billing'], asks: [], pending: [] }]],
    ['has its answer on the way', [billing([], { pending: ['q1'] })]],
    ['asks something new', [billing([{ id: 'q3', kind: 'question', title: 'Who hears about a failed charge?' }])]],
    ['shows a dialog instead', [billing([{ id: 'dialog', kind: 'dialog', title: 'Claude Code asks' }])]],
  ]
  for (const [why, sessions] of UNSURE)
    test(`stays when that session ${why}`, async () => {
      const s = onSession()
      await s.check([billing([RETRY])])
      await s.check(sessions)
      expect(s.open()).toEqual(['d1'])
    })

  test('stays until everything it names is answered', async () => {
    const s = onSession({ ask: 'Two questions wait in the Billing tab: the retry and the logo' })
    await s.check([billing([RETRY, OTHER])])
    await s.check([billing([OTHER])])
    expect(s.open()).toEqual(['d1'])
    await s.check([billing([])])
    expect(s.open()).toEqual([])
  })

  test('forgets what it saw once its words change', async () => {
    const s = onSession()
    await s.check([billing([RETRY, OTHER])])
    s.reword('Answer Billing tab: refund whom?')
    await s.check([billing([OTHER])])
    expect(s.open()).toEqual(['d1'])
  })

  test('stays open after an Undo', async () => {
    const s = onSession()
    await s.check([billing([RETRY])])
    await s.check([billing([])])
    s.undo()
    await s.check([billing([])])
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
