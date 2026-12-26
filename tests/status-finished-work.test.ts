import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { statusListRows } from '../core/view/status-folds'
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
  page(o, now).rows.map(r => (r.kind === 'subject' || r.kind === 'child' ? r.name : r.text))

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

test('a met goal whose milestones hold no work keeps them behind one line until a look has shown each of them done', () => {
  const underWay = after(
    opened(0),
    'GOAL: App launched | working Alpha built; queued Beta tested; queued Docs written; queued Store listing live',
    2 * MIN,
  )
  const met = after(underWay, ['m1', 'm2', 'm3', 'm4'].map(id => `DONE: ${id} | done`).join('\n'), 10 * MIN)
  const pageAfter = (lastLookAt: number | null) => page({ ...met, lastLookAt }, NOW)
  const finishedIn = (p: ReturnType<typeof page>) =>
    p.rows.flatMap(r => (r.kind === 'work-fold' ? [[r.text, ...r.rows.map(x => x.id)]] : []))
  const folded = [['4 done', 'm1', 'm2', 'm3', 'm4']]

  expect(pageAfter(null).goal).toMatchObject({ isMet: true, milestonesLine: null })
  expect(finishedIn(pageAfter(null))).toEqual(folded)
  expect(finishedIn(pageAfter(9 * MIN))).toEqual(folded)
  expect(pageAfter(11 * MIN).goal?.milestonesLine).toBe('Alpha built, Beta tested, +2 more')

  const onScreen = (ids: string[], at: number) => Object.fromEntries(ids.map(id => [id, at + 1]))
  const first = lookedAt(met, onScreen(['m1'], NOW))
  const second = lookedAt(first, onScreen(['m2', 'm3', 'm4'], NOW + MIN), NOW + MIN)

  expect(page(first, NOW + MIN).goal?.milestonesLine).toBeNull()
  expect(finishedIn(page(first, NOW + MIN))).toEqual(
    [['4 done', 'm2', 'm3', 'm4', 'm1']].map(ids => expect.arrayContaining(ids)),
  )
  expect(upgradeStatus(first)?.missedInLastLook).toEqual(first.missedInLastLook)
  expect(page(second, NOW + 2 * MIN).goal?.milestonesLine).toBe('Alpha built, Beta tested, +2 more')
})

test('a milestone dropped since the last look stays in the shut fold of finished work until a look shows its row', () => {
  const start = after(null, 'NEW: working | Import | reads files', MIN)
  const goal = after(
    start,
    'GOAL: Import ready to demo | done Parsing works; done Errors explained; working Demo script; queued Docs written',
    2 * MIN,
  )
  const o = { ...after(goal, 'DROP: m4 | cut', 6 * MIN), lastLookAt: 5 * MIN }
  const unopened = lookedAt(o, {})
  const opened = lookedAt(unopened, { m1: NOW + MIN, m2: NOW + MIN, m4: NOW + MIN }, NOW + MIN)

  expect(namesOf(o)).toEqual(['2 done, 1 dropped', 'Import'])
  expect(namesOf(unopened, NOW + MIN)).toEqual(['2 done, 1 dropped', 'Import'])
  expect(namesOf(opened, NOW + 2 * MIN)).toEqual(['2 done', 'Import'])
})
