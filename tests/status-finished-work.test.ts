import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { statusListRows } from '../core/view/status-folds'
import { seenWorkIds } from '../core/view/status-page'
import type { SessionStatus } from '../types'
import { MIN, after, page } from './status-helpers'

const NOW = 100 * MIN

const opened = (count: number) =>
  after(
    null,
    [
      'NEW: working | Open task | started',
      ...Array.from({ length: count }, (_, n) => `NEW: working | Task ${n + 1} | started`),
    ].join('\n'),
    MIN,
  )

const finished = (count: number): SessionStatus =>
  Array.from({ length: count }, (_, n) => n + 1).reduce(
    (o, n) => after(o, `DONE: s${n + 1} | shipped ${n}`, (10 + n) * MIN),
    opened(count),
  )

const withDelegate = (o: SessionStatus, ref: string, endedAt: number) => {
  const child = {
    ref,
    kind: 'delegate' as const,
    name: `Review ${ref}`,
    startedAt: 2 * MIN,
    endedAt,
    lastActivityAt: endedAt,
    delegateState: 'finished' as const,
  }

  return withChild(o, child, endedAt) ?? o
}

const namesOf = (o: SessionStatus, now = NOW) =>
  page(o, now).rows.map(r =>
    r.kind === 'subject' || r.kind === 'child' ? r.name : r.kind === 'counts' ? r.id : r.text,
  )

function lookedAt(o: SessionStatus, shown: Record<string, number> | 'all', at = NOW): SessionStatus {
  const looked = lookEnded(lookStarted(o, at), at + LOOK_MIN_MS, shown)
  if (!looked) throw new Error('no Status')

  return looked
}

test('finished work and finished delegates show together, newest first, two as rows and the rest named in one line, until a look shows them', () => {
  const o = withDelegate({ ...finished(3), lastLookAt: 5 * MIN }, 'a', 12 * MIN + 1)

  expect(namesOf(o)).toEqual(['Open task', 'Task 3', 'Review a', 'Done: Task 2, Task 1'])
  expect(namesOf(lookedAt(o, 'all'), NOW + MIN)).toEqual(['Open task'])
})

test('a lone finished row leaves once a look showed it, and one the look did not reach stays', () => {
  const o = withDelegate({ ...finished(1), lastLookAt: 5 * MIN }, 'a', 13 * MIN)
  const rows = statusListRows(page(o, NOW))
  const shownIds = rows.filter(r => r.kind !== 'child').flatMap(seenWorkIds)
  const looked = lookedAt(o, Object.fromEntries(shownIds.map(id => [id, NOW + 1])))

  expect(namesOf(o)).toEqual(['Open task', 'Review a', 'Task 1'])
  expect(namesOf(looked, NOW + MIN)).toEqual(['Open task', 'Review a'])
  expect(namesOf(lookedAt(looked, 'all', NOW + 2 * MIN), NOW + 3 * MIN)).toEqual(['Open task'])
})
