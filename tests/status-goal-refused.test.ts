import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus } from '../core/domain/status'
import { removeGoal, restatesGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { GOAL_LEFT_MS } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import type { SessionStatus } from '../types'
import { linked, MIN, NEW_WORK, NEXT } from './status-goal-gate-world'
import { after } from './status-helpers'

const KEPT = ['Sync fixed', 'Cleanup done', 'Widgets in', '2.5 published']

test('beside a refused GOAL line that names another goal, MILESTONE and SERVES lines for milestones the goal lacks change nothing, and lines for its own milestones apply', () => {
  const o = linked()
  const at = 25 * MIN
  const refused = after(
    o,
    [
      NEW_WORK,
      NEXT,
      'MILESTONE: working | Share extension in | links make notes',
      'MILESTONE: working | Widgets in | polish started',
      'SERVES: s3 | Share extension in',
    ].join('\n'),
    at,
  )
  const retired = after(o, `${NEXT}\nRETIRE: moved on\nMILESTONE: working | Share extension in | links make notes`, at)
  const typed = after(
    setTypedGoal(o, 'Ship 2.5 with sync', at),
    `${NEXT}\nMILESTONE: queued | 2.5 live | not started\nMILESTONE: queued | Store review | not started`,
    at + MIN,
  )

  expect(refused.goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(refused.goal?.text).toBe('Notes 2.5 in the store')
  expect(refused.milestones.map(m => m.name)).toEqual(KEPT)
  expect(refused.milestones[2]).toMatchObject({ status: 'working', text: 'polish started' })
  expect(refused.serves).toEqual({ s1: 'm2', s2: 'm3' })
  expect(retired.goalRefused?.line).toBe('retire')
  expect(retired.milestones.map(m => m.name)).toEqual(KEPT)
  expect(typed.goalRefused).toEqual({ line: 'goal', why: 'typed' })
  expect(typed.milestones.map(m => m.name)).toEqual(['2.5 live', 'Store review'])
})

test('beside a refused GOAL line that restates the goal that runs, or lists its milestones under other words, MILESTONE and SERVES lines add to that goal', () => {
  const o = after(linked(), NEW_WORK, 22 * MIN)
  const share = 'MILESTONE: working | Share extension in | links make notes\nSERVES: s3 | Share extension in'
  const restated = 'GOAL: Notes 2.5 in the store | working Cleanup done; queued Share extension in'
  const listed =
    'GOAL: Ship the next release | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published'

  for (const line of [restated, listed]) {
    const added = after(o, `${line}\n${share}`, 25 * MIN)
    const milestone = added.milestones.find(m => m.name === 'Share extension in')
    expect(added.goalRefused?.line).toBe('goal')
    expect(added.goal?.text).toBe('Notes 2.5 in the store')
    expect(added.milestones.map(m => m.name)).toEqual([...KEPT, 'Share extension in'])
    expect(added.serves.s3).toBe(milestone?.id)
  }
})

test('a GOAL line with too few milestones after a RETIRE that clears a goal is asked once more, and the GOAL of the second answer sets the goal', async () => {
  const stuck = after(linked(), 'DONE: m2 | crash fix merged\nDONE: m3 | widgets landed', 30 * MIN)
  const at = 30 * MIN + GOAL_LEFT_MS
  const answers = [
    `RETIRE: 2.5 shipped, the work moved on\n${NEW_WORK}\nGOAL: Notes 2.6 on TestFlight | working Share extension in`,
    `${NEXT}\nSERVES: Share extension | Share extension in`,
  ]
  const prompts: string[] = []
  const { answer } = await askStatus(
    async prompt => {
      prompts.push(prompt ?? '<prompt>')
      return { text: answers.shift() ?? null }
    },
    statusRetry({ last: stuck, asks: [], tasks: [], now: at }, '<prompt>', 'reply'),
  )
  if (answer === null) throw new Error('the answer and its retry applied nothing')
  const o: SessionStatus | null = applyStatus(stuck, answer, at, new Set())

  expect(prompts).toHaveLength(2)
  expect(o?.goal?.text).toBe('Notes 2.6 on TestFlight')
  expect(o?.milestones.map(m => m.name)).toEqual(['Share extension in', '2.6 beta up'])
})

test('a GOAL after a met goal advances to the next stage when it uses different words and adds an open milestone', () => {
  const ready = after(
    null,
    'NEW: working | Eval fixes | checks running\nGOAL: Status eval fixes ready to merge | done Fixes coded; working Checks pass\nSERVES: s1 | m2',
    20,
  )
  const merged = after(
    ready,
    'DONE: m2 | Checks pass\nGOAL: Status eval fixes merged | done Fixes ready: all checks pass; queued Fixes merged: awaits merge decision\nSERVES: s1 | Fixes merged',
    30,
  )
  const storeReady = after(
    null,
    'NEW: working | Build | uploading\nGOAL: Notes 2.5 ready for the store | done Build signed; working Checks pass',
    20,
  )
  const storeMet = after(storeReady, 'DONE: m2 | checks pass', 30)
  const storeLive = after(storeMet, 'GOAL: Notes 2.5 in the store | done Build ready; queued 2.5 live', 40)

  expect(merged.goalRefused).toBeNull()
  expect(merged.goal).toMatchObject({ text: 'Status eval fixes merged', was: 'Status eval fixes ready to merge' })
  expect(merged.serves).toEqual({ s1: merged.milestones[1]!.id })
  expect(storeLive.goalRefused).toBeNull()
  expect(storeLive.goal).toMatchObject({ text: 'Notes 2.5 in the store', was: 'Notes 2.5 ready for the store' })
})

test('a GOAL after a met goal stays refused when it reuses the goal words, adds no open milestone, reuses old milestone names, or the goal is not met', () => {
  const ready = after(
    null,
    'NEW: working | Eval fixes | checks running\nGOAL: Status eval fixes ready to merge | done Fixes coded; working Checks pass',
    20,
  )
  const met = after(ready, 'DONE: m2 | Checks pass', 30)
  const sameWords = after(met, 'GOAL: Status eval fixes, ready to merge | done Fixes ready; queued Fixes merged', 40)
  const noOpen = after(met, 'GOAL: Status eval fixes merged | done Fixes ready; done Fixes merged', 40)
  const reusedNames = after(met, 'GOAL: Status eval fixes merged | done Fixes coded; working Checks pass', 40)
  const unmet = after(
    ready,
    'GOAL: Status eval fixes merged | done Fixes ready; queued Fixes merged: awaits merge decision',
    40,
  )

  for (const o of [sameWords, noOpen, reusedNames, unmet]) {
    expect(o.goalRefused).toEqual({ line: 'goal', why: 'restates' })
    expect(o.goal?.text).toBe('Status eval fixes ready to merge')
  }
})

test('restatesGoal, removedGoals, and previous goal checks remain unchanged', () => {
  const ready = after(
    null,
    'NEW: working | Eval fixes | checks running\nGOAL: Status eval fixes ready to merge | done Fixes coded; working Checks pass',
    20,
  )
  const removed = after(removeGoal(ready, 25), 'NEW: working | Eval fixes | merging', 30)
  const afterRemoved = after(
    removed,
    'GOAL: Status eval fixes merged | done Fixes ready; queued Fixes merged: awaits merge decision',
    40,
  )
  const met = after(ready, 'DONE: m2 | Checks pass', 25)
  const moved = after(
    met,
    'NEW: working | Docs | drafting\nGOAL: Release docs drafted | working Docs drafted; queued Docs reviewed',
    30,
  )
  const backToPrevious = after(
    after(moved, 'DONE: m3 | drafted\nDONE: m4 | reviewed', 35),
    'GOAL: Status eval fixes merged | done Fixes ready; queued Fixes merged: awaits merge decision',
    40,
  )

  expect(restatesGoal('Status eval fixes merged', 'Status eval fixes ready to merge')).toBe(true)
  expect(afterRemoved.goalRefused).toEqual({ line: 'goal', why: 'restates' })
  expect(afterRemoved.goal).toBeNull()
  expect(backToPrevious.goalRefused).toEqual({ line: 'goal', why: 'restates' })
  expect(backToPrevious.goal?.text).toBe('Release docs drafted')
})
