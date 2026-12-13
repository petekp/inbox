import { statusPrompt } from '../core/domain/status-prompt'
import type { SessionStatus } from '../types'
import { after } from './status-helpers'

export const MIN = 60_000
const GOAL =
  'GOAL: Notes 2.5 in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published'
const WORK = 'NEW: working | Launch crash | fix in review\nNEW: waits-on-other | Widget polish | handed off'
export const NEXT = 'GOAL: Notes 2.6 on TestFlight | working Share extension in; queued 2.6 beta up'
export const NEW_WORK = 'NEW: working | Share extension | links make notes'

const exchange = {
  person: 'Go on',
  trigger: null,
  activity: [],
  reply: 'Done.',
  turn: 3,
  press: null,
  screen: '',
  tasks: [],
}
export const goalBlock = (o: SessionStatus, now: number) =>
  /<goal>\n([\s\S]*?)\n<\/goal>/.exec(statusPrompt({ last: o, asks: [], tasks: [], now }, exchange))?.[1] ?? null

export const linked = (): SessionStatus => after(null, `${WORK}\n${GOAL}\nSERVES: s1 | m2\nSERVES: s2 | m3`, 20 * MIN)
