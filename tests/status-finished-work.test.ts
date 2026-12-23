import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { shownMilestones, statusListRows } from '../core/view/status-folds'
import { upgradeStatus } from '../core/domain/status-upgrade'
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

test('a look counts only the finished work it drew or named as seen, so the rest shows on the next visits until each piece has had a row or a name', () => {
  const visit = (o: SessionStatus, at: number) => {
    const shownIds = statusListRows(page(o, at)).flatMap(seenWorkIds)
    return lookedAt(o, Object.fromEntries(shownIds.map(id => [id, at + 1])), at)
  }
  const o = after(withDelegate({ ...finished(6), lastLookAt: 5 * MIN }, 'a', 10 * MIN), 'LINK: c1 | s2', 20 * MIN)
  const second = visit(o, NOW)
  const third = visit(second, NOW + MIN)

  expect(namesOf(o)).toEqual(['Open task', 'Task 6', 'Task 5', 'Done: Task 4, Task 3, +2 more'])
  expect(namesOf(second, NOW + MIN)).toEqual(['Open task', 'Task 2', 'Task 1', 'Review a'])
  expect(namesOf(third, NOW + 2 * MIN)).toEqual(['Open task'])

  const refs = ['b', 'c', 'd', 'e', 'f']
  const unlinked = refs.reduce<SessionStatus>((s, ref, n) => withDelegate(s, ref, (10 + n) * MIN), {
    ...opened(0),
    lastLookAt: 5 * MIN,
  })
  const held = after(unlinked, refs.map((_, n) => `LINK: c${n + 1} | s1`).join('\n'), 20 * MIN)
  const later = visit(held, NOW)
  const lone = after(
    withDelegate(after(null, 'NEW: working | Review z | started', MIN), 'z', 10 * MIN),
    'LINK: c1 | s1',
    20 * MIN,
  )

  expect(namesOf(held)).toEqual(['Open task', 'Review f', 'Review e', 'Review d', '+ 2 more'])
  expect(namesOf(later, NOW + MIN)).toEqual(['Open task', 'Review c', 'Review b'])
  expect(namesOf(lone)).toEqual(['Review z'])
  expect(visit(lone, NOW).missedInLastLook).toEqual({})
})

test('a met goal whose milestones hold no work keeps them drawn until a look has shown each of them done', () => {
  const underWay = after(
    opened(0),
    'GOAL: App launched | working Alpha built; queued Beta tested; queued Docs written; queued Store listing live',
    2 * MIN,
  )
  const met = after(underWay, ['m1', 'm2', 'm3', 'm4'].map(id => `DONE: ${id} | done`).join('\n'), 10 * MIN)
  const goalAfter = (lastLookAt: number | null) => page({ ...met, lastLookAt }, NOW).goal
  const names = ['Alpha built', 'Beta tested', 'Docs written', 'Store listing live']

  expect(goalAfter(null)).toMatchObject({ isMet: true, milestonesLine: null })
  expect(shownMilestones(goalAfter(null)).map(m => m.name)).toEqual(names)
  expect(shownMilestones(goalAfter(9 * MIN)).map(m => m.name)).toEqual(names)
  expect(goalAfter(11 * MIN)?.milestonesLine).toBe('Alpha built, Beta tested, +2 more')

  const onScreen = (ids: string[], at: number) => Object.fromEntries(ids.map(id => [id, at + 1]))
  const first = lookedAt(met, onScreen(['m1'], NOW))
  const second = lookedAt(first, onScreen(['m2', 'm3', 'm4'], NOW + MIN), NOW + MIN)

  expect(page(first, NOW + MIN).goal?.milestonesLine).toBeNull()
  expect(shownMilestones(page(first, NOW + MIN).goal).map(m => m.name)).toEqual(names)
  expect(upgradeStatus(first)?.missedInLastLook).toEqual(first.missedInLastLook)
  expect(page(second, NOW + 2 * MIN).goal?.milestonesLine).toBe('Alpha built, Beta tested, +2 more')
})
