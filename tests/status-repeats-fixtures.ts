import type { SessionStatus } from '../types'
import { after } from './status-helpers'

const START = [
  'HEAD: Import | Making CSV import ready to demo',
  'NEW: working | CSV import | bad rows skipped',
  'NEW: queued | Demo script | outline not started',
  'NEW: working | Dark mode | toggle drawn',
].join('\n')
export const GOAL = 'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script'

export const started = (): SessionStatus => after(null, START, 10)
export const withGoal = (): SessionStatus => after(started(), GOAL, 20)

export const DONE_WORK = [
  'SERVES: s2 | m3',
  'NEW: working | Script outline | drafting',
  'NEW: working | Voice over | recording',
  'SERVES: s4 | m3',
  'SERVES: s5 | m3',
  'DONE: s4 | outline written',
  'DONE: s5 | voice recorded',
].join('\n')
