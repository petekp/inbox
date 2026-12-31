import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Session, Subject } from '../types'
import { LEFT, sessionOf, statusOf, stepsOf } from './steps-helpers'
import type { Step } from './steps-helpers'

const FINISHED = 200

const finishedWork = (n: number): Subject => ({
  id: `s${n}`,
  name: `Finished part ${n}`,
  status: 'done',
  text: '',
  was: null,
  merged: null,
  into: null,
  createdAt: LEFT,
  changedAt: LEFT,
  closedAt: LEFT,
})

function lookUpsWith(steps: number): number {
  let lookUps = 0
  const open = Array.from({ length: steps }, (_, n): Step => [`Step number ${n}`, 'working'])
  const subjects = Array.from({ length: FINISHED }, (_, n) => finishedWork(n))
  const serves = Object.fromEntries(subjects.map((x, n) => [x.id, `m${(n % steps) + 1}`]))
  const counted = new Proxy(serves, {
    get: (all, id, on) => {
      lookUps += 1
      return Reflect.get(all, id, on)
    },
  })
  const s: Session = sessionOf({ ...statusOf(open), subjects, serves: counted })
  expect(stepsOf(s).steps.length).toBe(steps)

  return lookUps
}

test('each further step passes over the finished work at most twice', () => {
  const passes = (lookUpsWith(12) - lookUpsWith(3)) / FINISHED / 9

  expect(passes).toBeLessThanOrEqual(2)
})
