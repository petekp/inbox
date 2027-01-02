import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withChild } from '../core/domain/status-children'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { NO_LINK_TARGETS } from '../core/view/status-links'
import { stepsPage } from '../core/view/steps-left'
import type { SessionStatus } from '../types'
import { holding } from './set-milestones-world'
import { after, MIN } from './status-helpers'

const STILL = { turn: { is: 'fresh' as const }, openDialog: null }

function placesOf(o: SessionStatus, now: number) {
  const { other } = stepsPage(holding(o), now, NO_LINK_TARGETS, STILL)
  const rows = [
    ...(other?.rows ?? []).map(r => ({ r, part: other?.text })),
    ...(other?.folds ?? []).flatMap(f => f.rows.map(r => ({ r, part: f.text }))),
  ]

  return rows.flatMap(({ r, part }) => (r.kind === 'subject' ? [`${part}: ${r.name}`] : []))
}

const helped = (o: SessionStatus | null) =>
  withChild(
    o,
    { ref: 'a1', kind: 'subagent', name: 'Truncate', startedAt: MIN, endedAt: null, lastActivityAt: null },
    MIN,
  )

describe('work an answer saves as working with only "Not started"', () => {
  const NEW = 'NEW: working | Truncate suffix | Not started'

  test('waits while nothing works on it', () => {
    for (const text of ['Not started', 'not started yet', 'Not yet started.']) {
      const o = after(null, `NEW: working | Truncate suffix | ${text}`, 2 * MIN)

      expect(placesOf(o, 3 * MIN)).toEqual(['1 more open: Truncate suffix'])
    }
  })

  test('is under way once its text says it began', () => {
    const o = after(after(null, NEW, 2 * MIN), 'SET: s1 | working | suffix cut, tests next', 3 * MIN)

    expect(placesOf(o, 4 * MIN)).toEqual(['Under way: Truncate suffix'])
  })

  test('is under way while a helper works on it, linked by the same answer or a later one', () => {
    const atOnce = after(helped(null), `${NEW}\nLINK: c1 | Truncate suffix`, 2 * MIN)
    const later = after(helped(after(null, NEW, 2 * MIN)), 'LINK: c1 | s1', 3 * MIN)

    expect(atOnce.subjects[0]?.status).toBe('working')
    for (const o of [atOnce, later]) expect(placesOf(o, 4 * MIN)).toEqual(['Under way: Truncate suffix'])
  })

  test('keeps its time when an answer only calls it working again', () => {
    const o = after(
      after(null, 'NEW: queued | Truncate suffix | not started', 2 * MIN),
      'SET: s1 | working | Not started',
      9 * MIN,
    )

    expect(o.subjects[0]).toMatchObject({ status: 'queued', changedAt: 2 * MIN })
  })

  test('waits when an earlier build saved it as working', () => {
    const o = after(null, NEW, 2 * MIN)
    const saved = { ...o, subjects: o.subjects.map(s => ({ ...s, status: 'working' })) }

    expect(upgradeStatus(JSON.parse(JSON.stringify(saved)))?.subjects[0]?.status).toBe('queued')
  })

  test('waits as a step of the goal too, until work on it runs', () => {
    const goal =
      'NEW: queued | Price list | not started\nGOAL: Shop open | working Prices shown: Not started; queued Cart works\nSERVES: s1 | Prices shown'
    const waiting = after(null, goal, 2 * MIN)
    const begun = after(waiting, 'SET: s1 | working | rows drawn', 3 * MIN)

    expect(waiting.milestones.map(m => m.status)).toEqual(['queued', 'queued'])
    expect(begun.milestones.map(m => m.status)).toEqual(['working', 'queued'])

    const more = after(begun, 'NEW: queued | Price sort | not started\nSERVES: s2 | Prices shown', 4 * MIN)
    const partDone = after(more, 'DONE: s1 | rows show\nSET: m1 | working | Not started', 5 * MIN)
    expect(partDone.milestones.map(m => m.status)).toEqual(['working', 'queued'])

    const outside = after(waiting, 'SET: s1 | waits-on-other | not started\nSET: m1 | working | Not started', 4 * MIN)
    expect(outside.milestones.map(m => m.status)).toEqual(['waits-on-other', 'queued'])
  })
})
