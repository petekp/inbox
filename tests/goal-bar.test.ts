import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { setTypedGoal } from '../core/domain/status-goal-ops'
import { segmentCells, SEGMENT_GAP_CELLS } from '../core/view/goal-bar'
import type { GoalBar } from '../core/view/goal-bar'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { EMPTY } from '../core/domain/ledger'
import type { SessionStatus } from '../types'
import { after, askItem, page } from './status-helpers'

const START = 'HEAD: Import | Lining up the Friday demo\nNEW: working | CSV import | bad rows skipped'
const GOAL =
  'GOAL: Import ready to demo | done Parsing works; done Errors explained; working Demo script; queued Docs written'

const withGoal = (): SessionStatus => after(after(null, START, 5), GOAL, 10)

const barOf = (o: SessionStatus | null): GoalBar => {
  const bar = page(o, 90).goal?.bar
  if (!bar) throw new Error('the goal has no bar')

  return bar
}
const states = (o: SessionStatus) => barOf(o).segments.map(s => s.state)
const slotCells = (bar: GoalBar, columns: number) =>
  Array.from({ length: bar.slots }, (_, n) => segmentCells(bar, columns, n))

test('the bar has a segment for each milestone in their order, and counts the finished ones out of all', () => {
  expect(barOf(withGoal())).toEqual({
    segments: [
      { state: 'done', tone: null },
      { state: 'done', tone: null },
      { state: 'under-way', tone: null },
      { state: 'to-come', tone: null },
    ],
    slots: 5,
    label: '2 of 4 milestones done',
  })
})

test('an added milestone makes the bar a segment longer and moves none before it', () => {
  const added = after(withGoal(), 'MILESTONE: queued | Beta sent | not started', 20)

  expect(states(added)).toEqual([...states(withGoal()), 'to-come'])
  expect(barOf(added).label).toBe('2 of 5 milestones done')
  expect(slotCells(barOf(added), 60)).toEqual(slotCells(barOf(withGoal()), 60))
})

test('a dropped milestone counts in neither number, and one that opens again empties its segment', () => {
  const dropped = after(withGoal(), 'DROP: m4 | cut', 20)
  const reopened = after(withGoal(), 'SET: m2 | working | one error left', 20)

  expect(barOf(dropped).label).toBe('2 of 3 milestones done')
  expect(states(dropped)).toHaveLength(3)
  expect(barOf(reopened).label).toBe('1 of 4 milestones done')
  expect(states(reopened).filter(s => s === 'done')).toHaveLength(1)
})

test('a met goal turns every segment green', () => {
  const met = after(withGoal(), 'DONE: m3 | written\nDONE: m4 | written', 20)

  expect(barOf(met)).toMatchObject({ label: '4 of 4 milestones done' })
  expect(new Set(barOf(met).segments.map(s => `${s.state} ${s.tone}`))).toEqual(new Set(['done success']))
})

test('a milestone an open question holds up takes the question’s color in the bar', () => {
  const overview = after(withGoal(), 'LINK: i1 | m3', 20, new Set(['i1']))
  const held = { ...emptySession(), ledger: { ...EMPTY, items: [askItem('i1')], overview } }

  expect(sessionView(held, 90, 0, NO_HOLDS).statusPage.goal?.bar?.segments.map(s => s.tone)).toEqual([
    null,
    null,
    'needsYou',
    null,
  ])
})

test('no bar draws without a goal or while a typed goal waits for its milestones', () => {
  const noGoal = after(null, START, 10)

  expect(page(noGoal, 90).goal?.bar ?? null).toBeNull()
  expect(page(setTypedGoal(withGoal(), 'Ship 2.6 with import', 20), 90).goal).toMatchObject({ bar: null })
})

test('a full bar spans the line, and a segment keeps a cell in a line too narrow for the bar', () => {
  const bar = barOf(after(withGoal(), 'MILESTONE: queued | Beta sent | not started', 20))
  const drawn = (columns: number) =>
    slotCells(bar, columns).reduce((sum, cells) => sum + cells) + (bar.slots - 1) * SEGMENT_GAP_CELLS

  for (const columns of [24, 36, 60, 110]) expect(drawn(columns)).toBe(columns)
  expect(slotCells(bar, 8)).toEqual([1, 1, 1, 1, 1])
})
