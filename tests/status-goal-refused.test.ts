import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askStatus } from '../core/domain/status'
import { setTypedGoal } from '../core/domain/status-goal-ops'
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
