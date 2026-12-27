import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withChild } from '../core/domain/status-children'
import { everyStatusRow } from '../core/view/status-folds'
import type { SessionStatus } from '../types'
import { after, page } from './status-helpers'
import { DONE_WORK, withGoal } from './status-repeats-fixtures'

test('an open milestone over a done subject named alike keeps its own row, and the subject sits in the fold of finished work under its own name while new, and leaves the page once seen', () => {
  const finished = (lookAt: number) => ({
    ...after(after(withGoal(), 'SERVES: s3 | m3\nDONE: s2 | script recorded', 30), DONE_WORK, 35),
    lastLookAt: lookAt,
  })
  const fresh = page(finished(20), 50)
  const seen = page(finished(40), 50)
  const demoRows = (p: ReturnType<typeof page>) =>
    everyStatusRow(p).filter(r => r.kind === 'subject' && r.name === 'Demo script')

  for (const p of [fresh, seen])
    expect(p.goal?.milestones.find(x => x.id === 'm3')).toMatchObject({
      name: 'Demo script',
      subject: null,
      rows: [{ kind: 'subject', id: 's3' }],
    })
  expect(demoRows(fresh)).toMatchObject([{ id: 's2', text: 'script recorded' }])
  expect(demoRows(seen)).toEqual([])
})

test('finished work keeps each delegate row once in the fold of finished work, and a finished subject whose text only repeats its name draws its name alone', () => {
  const child = (ref: string, endedAt: number) => ({
    ref,
    kind: 'subagent' as const,
    name: `Delegate ${ref}`,
    startedAt: 31,
    endedAt,
    lastActivityAt: endedAt,
    delegateState: 'finished' as const,
  })
  const linkedTo = (o: SessionStatus, pairs: [string, string][]) =>
    pairs.reduce(
      (last, [ref, subject], n) =>
        after(withChild(last, child(ref, 36), 36), `LINK: c${o.nextChildId + n} | ${subject}`, 36),
      o,
    )
  const recorded = after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | script recorded', 30)
  const pairs: [string, string][] = [
    ['a', 's2'],
    ['b', 's4'],
  ]
  const withDelegates = { ...linkedTo(after(recorded, DONE_WORK, 35), pairs), lastLookAt: 20 }
  const repeated = after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | Demo script', 35)
  const bare = { ...linkedTo(repeated, [['a', 's2']]), lastLookAt: 20 }
  const rowsNamed = (o: SessionStatus, id: string) => everyStatusRow(page(o, 50)).filter(r => r.id === id)

  for (const id of ['c1', 'c2', 's2']) expect(rowsNamed(withDelegates, id)).toHaveLength(1)
  expect(rowsNamed(bare, 'c1')).toHaveLength(1)
  expect(rowsNamed(bare, 's2')).toMatchObject([{ kind: 'subject', name: 'Demo script', text: null }])
})
