import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { withChild } from '../core/domain/status-children'
import { withHelperNames } from '../core/view/coordinator-status'
import type { Child, SessionStatus } from '../types'
import { MIN, after, askItem, page, shape } from './status-helpers'

const NOW = 100 * MIN
const withHelpers = (o: SessionStatus | null, names: string[], changes: Partial<Child> = {}) => {
  const started = names.reduce(
    (status, name, n) =>
      withChild(
        status,
        {
          ref: `t${n}`,
          kind: 'delegate',
          name,
          startedAt: 50 * MIN,
          endedAt: null,
          lastActivityAt: NOW - n * MIN,
          delegateState: 'working',
          ...changes,
        },
        NOW,
      ),
    o,
  )
  if (started === null) throw new Error('no helper was started')

  return started
}
const linked = (o: SessionStatus, subjectId: string) => {
  const status = after(o, o.children.map(c => `LINK: ${c.id} | ${subjectId}`).join('\n'), 50 * MIN)
  if (status === null) throw new Error('no helper was linked')

  return status
}
const named = (o: SessionStatus, names: Record<string, string>) =>
  withHelperNames(page(o, NOW), o.children, new Map(Object.entries(names)))

const MASTS = 'NEW: working | Masts | two raised'

test('a coordinator’s Status names each helper that runs or waits under its work by its session, and counts finished ones', () => {
  const o = linked(withHelpers(after(null, MASTS, 10 * MIN), ['Rope', 'Oars', 'Paint', 'Cloth', 'Tar']), 's1')
  const names = { c1: 'Rope shed', c4: 'Cloth loft' }

  expect(shape(page(o, NOW).rows).at(-1)).toBe('└ + 2 more running')
  expect(shape(named(o, names).rows)).toEqual([
    '● Masts: two raised ┐',
    '├ ● Rope shed',
    '├ ● Oars',
    '├ ● Paint',
    '├ ● Cloth loft',
    '└ ● Tar',
  ])

  const children = o.children.map(c => (c.id === 'c5' ? { ...c, delegateState: 'finished' as const } : c))
  expect(shape(named({ ...o, children }, names).rows).slice(-2)).toEqual(['├ ● Cloth loft', '└ + 1 more'])
})

test('a helper has a row under its work once its session’s name differs, and none while the two read the same', () => {
  const start = after(null, MASTS, 10 * MIN)
  const alike = linked(withHelpers(start, ['Masts']), 's1')
  const other = linked(withHelpers(start, ['Raise them']), 's1')

  expect(shape(named(alike, { c1: 'Mast crew' }).rows)).toEqual(['● Masts: two raised ┐', '└ ● Mast crew'])
  expect(shape(named(other, { c1: 'masts' }).rows)).toEqual(['● Masts: two raised'])
  expect(named(other, { c1: 'masts' }).rows[0]).toMatchObject({ standsFor: 'c1', foldCount: 0, hasChildren: false })
  expect(named(alike, {}).rows).toEqual(page(alike, NOW).rows)
})

test('a milestone drawn as its one piece of work gets the helper’s row by the same rule', () => {
  const goal = after(
    null,
    'GOAL: The boat sails | working Masts; queued Launch\nNEW: working | Masts | two raised\nSERVES: Masts | Masts',
    10 * MIN,
  )
  const o = linked(withHelpers(goal, ['Masts']), 's1')
  const milestoneOf = (names: Record<string, string>) => {
    const m = named(o, names).goal?.milestones[0]
    return m && [m.name, m.subject?.standsFor, m.foldCount, ...shape(m.rows)]
  }

  expect(milestoneOf({})).toEqual(['Masts', 'c1', 0])
  expect(milestoneOf({ c1: 'Mast crew' })).toEqual(['Masts', null, 1, '● Mast crew'])
})

test('a finished helper whose session is named apart from its held work has a row under it on a page with no goal', () => {
  const o = linked(withHelpers(after(null, MASTS, 10 * MIN), ['Masts']), 's1')
  const children = o.children.map(c => ({ ...c, delegateState: 'finished' as const, endedAt: 60 * MIN }))
  const held = page({ ...o, children, askSubjects: { i1: ['s1'] } }, NOW, {}, [askItem('i1')])
  const rows = withHelperNames(held, children, new Map([['c1', 'Mast crew']])).rows

  expect(shape(rows).at(-1)).toBe('└ ✓ Mast crew')
})
