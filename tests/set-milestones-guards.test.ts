import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { ANTIGRAVITY } from '../antigravity/src/texts'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { goalPressed } from '../core/domain/goal-press'
import { parseStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { endTurn } from '../core/runtime/session-turns'
import { upgradeSession } from '../core/view/session-files'
import type { Session } from '../types'
import {
  answered,
  call,
  GOAL,
  holding,
  LEFT_AT,
  leftBehind,
  listed,
  outOfDate,
  PHASES,
  phases,
  planned,
  prompted,
  statusOf,
} from './set-milestones-world'
import { MIN, page } from './status-helpers'

const PROGRESS =
  'NEW: working | CSV export | writing rows\nSERVES: s1 | m1\nDONE: m2 | comes over\nDONE: m3 | finds notes'
const underWay = () => answered(planned(), PROGRESS, 2 * MIN)
const PARTS = [{ name: 'Parts drawn' }, { name: 'Parts built' }]

const goalPress = (s: Session, action: 'remove-goal' | 'type', now: number, text = ''): Session => {
  const press = action === 'type' ? { action, id: 'goal', text } : { action, id: 'goal' }
  const r = goalPressed(s.ledger, press as Parameters<typeof goalPressed>[1], kind => ({ kind }) as never, now)
  if ('stale' in r) throw new Error('the press changed nothing')
  return { ...s, ledger: r.ledger }
}

test('another goal starts a milestone of a reused name anew, and one named by id keeps its state and work', () => {
  const byName = call(underWay(), { goal: 'Sync rewritten', milestones: phases(['Import', 'Export']) }, 3 * MIN)
  const everyName = call(underWay(), { goal: 'Sync rewritten', milestones: phases() }, 3 * MIN)
  const byId = call(
    underWay(),
    {
      goal: 'Sync rewritten',
      milestones: [{ id: 'm2', name: 'Import' }, { id: 'm1', name: 'Export' }, { name: 'Offline' }],
    },
    3 * MIN,
  )

  expect(listed(byName.state)).toEqual(['m10 Import queued', 'm11 Export queued'])
  expect(statusOf(byName.state).serves).toEqual({})
  expect(listed(everyName.state)).toEqual(PHASES.map((name, at) => `m${at + 10} ${name} queued`))
  expect(listed(byId.state)).toEqual(['m2 Import done', 'm1 Export working', 'm10 Offline queued'])
  expect(statusOf(byId.state).serves).toEqual({ s1: 'm1' })
  expect(byId.result).toContain('Dropped: "Search", "Tags"')
})

test('an answer that read the goal before changes no milestone of the goal the agent set while the call ran', () => {
  const before = statusOf(underWay()).goal?.setAt ?? null
  const next = call(
    underWay(),
    { goal: 'Sync rewritten', milestones: [{ id: 'm1', name: 'Export' }, { name: 'Tags' }, { name: 'Offline' }] },
    3 * MIN,
  ).state
  const late = parseStatus(
    [
      'DONE: m1 | rows written',
      'DONE: Tags | list in',
      'MILESTONE: done | Offline | works',
      'SERVES: s1 | Tags',
      'GOAL: Notes 3.1 out | working Built; queued Out',
    ].join('\n'),
  )
  if (late === null) throw new Error('the answer could not be read')
  const applied = applyStatus(statusOf(next), late, 4 * MIN, new Set(), before)
  if (applied === null) throw new Error('the answer left no Status')

  expect(listed(holding(applied))).toEqual(['m1 Export working', 'm10 Tags queued', 'm11 Offline queued'])
  expect(applied.serves).toEqual({ s1: 'm1' })
  expect(applied.goalRefused).toBeNull()
  expect(listed(answered(next, 'DONE: Tags | list in', 4 * MIN))).toContain('m10 Tags done')
})

test('a goal whose words the person edits keeps all nine milestones, their work and their hold against the Status call, and another goal waits for its own', () => {
  const s = underWay()
  const edited = goalPress(s, 'type', 3 * MIN, 'Notes 3.0 live in the app store')
  const answer = answered(
    edited,
    'MILESTONE: working | Export | rows\nMILESTONE: queued | Docs written | -\nDROP: m9 | later',
    4 * MIN,
  )

  expect(statusOf(edited).goal).toMatchObject({
    text: 'Notes 3.0 live in the app store',
    source: 'typed',
    isAwaitingMilestones: false,
  })
  expect(listed(edited)).toEqual(listed(s))
  expect(statusOf(edited).serves).toEqual({ s1: 'm1' })
  expect(listed(answer)).toEqual(listed(s))
  for (const text of ['Company website live', 'Notes 3.1 in the store'])
    expect(statusOf(goalPress(s, 'type', 3 * MIN, text)).goal?.isAwaitingMilestones).toBe(true)
})

test('after the person removes the goal, the agent sets another only once the work changes, however many answers come first', () => {
  const removed = goalPress(underWay(), 'remove-goal', 3 * MIN)
  const same = applyStatus(statusOf(removed), { kind: 'unchanged' }, 4 * MIN, new Set())
  if (same === null) throw new Error('the answer left no Status')
  const answeredOnce = holding(same)
  const saved = upgradeSession(JSON.parse(JSON.stringify(answeredOnce)))
  const moved = answered(answeredOnce, 'NEW: working | Site page | drafting', 5 * MIN)
  const site = { goal: 'Company website live', milestones: PARTS }

  for (const s of [removed, answeredOnce, saved]) {
    expect(call(s, site, 6 * MIN).state.ledger).toBe(s.ledger)
    expect(call(s, site, 6 * MIN).result).toContain('until the work changes')
    expect(statusOf(call(s, { ...site, user_asked: true }, 6 * MIN).state).goal?.text).toBe('Company website live')
  }
  expect(statusOf(call(moved, site, 6 * MIN).state).goal?.text).toBe('Company website live')
  expect(call(moved, { goal: GOAL, milestones: phases() }, 6 * MIN).state.ledger).toBe(moved.ledger)
})

test('the agent may set again a goal it replaced', () => {
  const replaced = call(planned(), { goal: 'Sync rewritten', milestones: PARTS }, 2 * MIN).state

  expect(statusOf(call(replaced, { goal: GOAL, milestones: phases() }, 3 * MIN).state).goal?.text).toBe(GOAL)
})

const told = () => prompted(leftBehind(planned()), LEFT_AT + MIN).state
const ended = (s: Session) => endTurn(CLAUDE_CODE, s, 'The site page is up.', false, LEFT_AT + 3 * MIN)

test('milestones whose work resumed before the turn ends stay the agent’s, which reads the note again when the work leaves them again', () => {
  const kept = ended(answered(told(), 'SET: m1 | working | rows again', LEFT_AT + 2 * MIN))

  expect(statusOf(kept).goal?.source).toBe('agent')
  expect(statusOf(kept).goal?.isAgentToldLeft).toBeUndefined()
  expect(listed(answered(kept, 'DROP: m9 | later', LEFT_AT + 4 * MIN))).toContain('m9 Launch queued')
})

test('milestones whose work the turn’s own answer shows resumed go back to the agent, and stay the Status call’s when it does not', () => {
  const resumed = answered(ended(told()), 'SET: m1 | working | rows again', LEFT_AT + 4 * MIN)
  const saved = upgradeSession(JSON.parse(JSON.stringify(ended(told()))))
  const away = answered(saved, 'SET: s1 | working | second page', LEFT_AT + 4 * MIN)

  expect(statusOf(resumed).goal).toMatchObject({ text: GOAL, source: 'agent', agentSetAt: MIN })
  expect(listed(answered(resumed, 'DROP: m9 | later', LEFT_AT + 5 * MIN))).toContain('m9 Launch queued')
  expect(statusOf(away).goal?.source).toBe('inferred')
  expect(listed(answered(away, 'SET: m1 | working | rows again\nDROP: m9 | later', LEFT_AT + 5 * MIN))).toContain(
    'm9 Launch dropped',
  )
})

test('a refused call in the turn that read the note leaves the milestones the agent’s, and the next prompt says so again', () => {
  const refused = call(told(), { milestones: phases(['Export']) }, LEFT_AT + 2 * MIN)
  const kept = ended(refused.state)

  expect(refused.result).toContain('Not set')
  expect(statusOf(kept).goal?.source).toBe('agent')
  expect(outOfDate(prompted(kept, LEFT_AT + 4 * MIN).notes)).toHaveLength(1)
})

test('where the host cannot tell a subagent’s call, another goal drops no finished or started milestone that remove does not name', () => {
  const other = { goal: 'Sync rewritten', milestones: PARTS }
  const s = underWay()
  const refused = call(s, other, 3 * MIN, ANTIGRAVITY)

  expect(refused.state.ledger).toBe(s.ledger)
  expect(refused.result).toContain('leaves out "Export", "Import", "Search"')
  expect(listed(call(s, { ...other, remove: ['m1', 'm2', 'm3'] }, 3 * MIN, ANTIGRAVITY).state)).toEqual([
    'm10 Parts drawn queued',
    'm11 Parts built queued',
  ])
  expect(statusOf(call(planned(), other, 3 * MIN, ANTIGRAVITY).state).goal?.text).toBe('Sync rewritten')
})

test('the page draws the agent’s open milestones in the agent’s order, whichever of them is under way', () => {
  const s = answered(
    planned(),
    'DONE: m2 | comes over\nSET: m4 | working | tag list\nSET: m6 | waits-on-other | server team',
    2 * MIN,
  )
  const drawn = page(statusOf(s), 3 * MIN).goal?.milestones.map(m => `${m.name} ${m.place}`)

  expect(drawn).toEqual([
    'Export next',
    'Search later',
    'Tags now',
    'Sharing later',
    'Sync now',
    'Widgets later',
    'Beta later',
    'Launch later',
  ])
})
