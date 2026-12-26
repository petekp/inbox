import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { goalLeftFor } from '../core/domain/status-goal-gate'
import { GOAL_HELD_MS } from '../core/domain/status-limits'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { SessionStatus } from '../types'
import { goalBlock, linked, MIN, NEW_WORK, NEXT } from './status-goal-gate-world'
import { after } from './status-helpers'

const PARKED_AT = 30 * MIN
const LATER = PARKED_AT + GOAL_HELD_MS

const parked = (): SessionStatus => after(linked(), 'SET: s1 | queued | set aside', PARKED_AT)
const side = (names: string[]) => names.flatMap(n => [`NEW: working | ${n} | started`, `SERVES: ${n} | -`]).join('\n')
const withSideWork = (o: SessionStatus, names = ['Onboarding tour', 'Share sheet', 'Dark mode']) =>
  after(o, side(names), 60 * MIN)
const openNames = (o: SessionStatus) =>
  o.subjects.filter(s => s.status !== 'done' && s.status !== 'dropped').map(s => s.name)

test('queued and waiting work unchanged for hours lets an inferred goal go once three later subjects serve none of it, and stays open', () => {
  const o = withSideWork(parked())
  const refused = after(o, 'RETIRE: moved on', LATER - MIN)
  const retired = after(o, 'RETIRE: moved on', LATER)
  const replaced = after(o, `${NEW_WORK}\n${NEXT}\nSERVES: Share extension | Share extension in`, LATER)

  expect(refused.goalRefused).toEqual({ line: 'retire', why: 'work-open' })
  expect(goalBlock(refused, LATER)).toBe('Notes 2.5 in the store (no work for 4h)')
  expect(goalBlock(o, LATER - MIN)).toBe('Notes 2.5 in the store')
  expect(retired).toMatchObject({ goal: null, serves: {} })
  expect(openNames(retired)).toEqual(openNames(o))
  expect(replaced.goal).toMatchObject({ text: 'Notes 2.6 on TestFlight', was: 'Notes 2.5 in the store' })
  expect(openNames(replaced)).toEqual([...openNames(o), 'Share extension'])
})

test('a GOAL that names one of the goal’s milestones again applies once the session moved on, though it leaves idle work with no place', () => {
  const o = withSideWork(parked())
  const answer = `${NEW_WORK}\nGOAL: Sharing out in 2.6 | queued Widgets in; working Sharing works\nSERVES: Share extension | Sharing works`

  expect(after(o, answer, LATER - MIN).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s1'] })
  expect(after(o, answer, LATER).goal?.text).toBe('Sharing out in 2.6')
})

test('work that runs, changed lately or waits on the person holds the goal, and so do fewer than three later subjects and a goal the person typed', () => {
  const o = withSideWork(parked())
  const asks = new Set(['i1'])
  const child = {
    id: 'c1',
    ref: 'herdr:t1',
    kind: 'delegate' as const,
    name: 'Crash fix',
    subjectId: 's1',
    startedAt: 40 * MIN,
    endedAt: null,
    lastActivityAt: null,
    delegateState: 'working' as const,
  }
  const held: Record<string, SessionStatus> = {
    'work under way': withSideWork(linked()),
    'work changed lately': after(o, 'SET: s1 | queued | waits for the crash log', 90 * MIN),
    'an ask on its work': after(o, 'LINK: i1 | s1', 90 * MIN, asks),
    'an ask on its milestone': after(o, 'LINK: i1 | m4', 90 * MIN, asks),
    'a delegate on its work': { ...o, children: [child] },
    'two later subjects': withSideWork(parked(), ['Onboarding tour', 'Share sheet']),
    'a third later subject dropped': after(o, 'DROP: s5 | not wanted', 90 * MIN),
    'a third later subject that serves the goal': after(o, 'SERVES: s5 | m4', 90 * MIN),
    'a goal the person typed': { ...o, goal: o.goal && { ...o.goal, source: 'typed' } },
  }

  expect(goalLeftFor(o, LATER)).toBe(GOAL_HELD_MS)
  expect(goalLeftFor({ ...o, children: [{ ...child, endedAt: 50 * MIN }] }, LATER)).toBe(GOAL_HELD_MS)
  for (const [name, status] of Object.entries(held)) {
    const retired = after(status, 'RETIRE: moved on', LATER, asks)
    expect({ name, left: goalLeftFor(status, LATER), goal: retired.goal?.text }).toEqual({
      name,
      left: null,
      goal: 'Notes 2.5 in the store',
    })
  }
})

test('an answer that takes the parked work up again, or links an ask to it, keeps the goal, and one that closes part of it lets the goal go', () => {
  const o = withSideWork(parked())
  const asks = new Set(['i1'])
  const goalAfter = (text: string) => after(o, text, LATER, asks).goal?.text ?? null

  for (const line of [
    'SET: s1 | working | back on it',
    'SET: s1 | waits-on-other | sent to review',
    'SET: m2 | working | back on it',
    'SET: m3 | working',
    'NEW: working | Crash log | reading it\nSERVES: Crash log | Cleanup done',
    'LINK: i1 | s1',
    'LINK: i1 | m3',
  ])
    for (const change of ['RETIRE: moved on', `${NEW_WORK}\n${NEXT}`])
      expect({ line, change, goal: goalAfter(`${line}\n${change}`) }).toEqual({
        line,
        change,
        goal: 'Notes 2.5 in the store',
      })
  expect(goalAfter('DONE: s1 | merged\nRETIRE: moved on')).toBeNull()
  expect(goalAfter('SET: s1 | queued | left for another day\nRETIRE: moved on')).toBeNull()
  expect(goalAfter('NEW: working | 2.6 beta | building\nSERVES: 2.6 beta | 2.5 published\nRETIRE: moved on')).toBeNull()
})

test('a GOAL over a goal that still holds idle work is refused for that work, so the call is asked again for the milestone it adds', () => {
  const o = withSideWork(parked(), ['Onboarding tour', 'Share sheet'])
  const goal =
    'GOAL: Notes 2.5 and beta out | queued Cleanup done; queued Widgets in; queued 2.5 published; queued Beta out'

  expect(after(o, goal, LATER).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
})

test('an idle leftover does not become the next goal after a met one or after a goal that went, until its work moves again', () => {
  const leftover = after(
    after(linked(), 'NEW: queued | Export folder | set aside\nSERVES: Export folder | -', PARKED_AT),
    'DONE: s1 | merged\nDONE: s2 | landed\nDONE: m4 | live in the store',
    60 * MIN,
  )
  const goal = 'GOAL: Export folder shipped | queued Export works; queued Export released'
  const answer = `${goal}\nSERVES: s3 | Export works`
  const refused = after(leftover, answer, LATER)
  const gone = after(withSideWork(parked()), 'RETIRE: moved on', LATER)
  const taken = [
    after(leftover, answer, LATER - MIN),
    after(leftover, `SET: s3 | working | folder picker started\n${answer}`, LATER),
    after(leftover, `${side(['Export formats'])}\n${answer}\nSERVES: Export formats | Export works`, LATER),
    after(leftover, `${answer}\nLINK: i1 | s3`, LATER, new Set(['i1'])),
    after(leftover, goal, LATER),
  ]

  expect(leftover.goal?.metAt).toBe(60 * MIN)
  expect(refused.goal?.text).toBe('Notes 2.5 in the store')
  expect(refused.goalRefused).toEqual({ line: 'goal', why: 'idle-work' })
  expect(goalBlock(refused, LATER)).toBe(
    'Notes 2.5 in the store (met)\nGOAL refused: the only open work it names has sat queued or waiting for hours. Write GOAL only for work under way or an outcome still to come.',
  )
  expect(upgradeStatus(refused)?.goalRefused).toEqual({ line: 'goal', why: 'idle-work' })
  expect(taken.map(o => o.goal?.text)).toEqual(taken.map(() => 'Export folder shipped'))
  expect(
    after(gone, 'GOAL: Crash gone | queued Crash fixed; queued Fix released\nSERVES: s1 | Crash fixed', LATER + MIN)
      .goal,
  ).toBeNull()
})
