import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { removeGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { EMPTY_SESSION_STATUS, GOAL_HELD_MS, GOAL_LEFT_SUBJECTS } from '../core/domain/status-limits'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recorded } from '../core/runtime/session-presses'
import { endTurn, notePrompt } from '../core/runtime/session-turns'
import { emptySession, upgradeSession } from '../core/view/session-files'
import type { Session, SessionStatus } from '../types'
import { goalBlock } from './status-goal-gate-world'
import { after, MIN, page } from './status-helpers'

const PHASES = ['Export', 'Import', 'Search', 'Tags', 'Sharing', 'Sync', 'Widgets', 'Beta', 'Launch']
const phases = (names = PHASES) => names.map(name => ({ name }))
const GOAL = 'Notes 3.0 in the store'

const holding = (overview: SessionStatus | null): Session => {
  const s = emptySession()
  return { ...s, ledger: { ...s.ledger, overview } }
}

const call = (s: Session, args: Record<string, unknown>, now: number) =>
  recorded(CLAUDE_CODE, s, 'set_milestones', args, now, TOOL_FIELDS, null)

const statusOf = (s: Session): SessionStatus => {
  const o = s.ledger.overview
  if (o === null) throw new Error('the session has no Status')
  return o
}

const listed = (s: Session) => statusOf(s).milestones.map(m => `${m.id} ${m.name} ${m.status}`)
const answered = (s: Session, lines: string, now: number) => holding(after(statusOf(s), lines, now))
const planned = () => call(holding(null), { goal: GOAL, milestones: phases() }, MIN).state

test('one set_milestones call shows the goal and all nine phases of a plan at once, in order, and its answer gives each id', () => {
  const { state, result, personLine } = call(holding(null), { goal: GOAL, milestones: phases() }, MIN)

  expect(statusOf(state).goal).toMatchObject({ text: GOAL, source: 'agent', isAwaitingMilestones: false })
  const drawn = page(statusOf(state), MIN).goal
  expect({ text: drawn?.text, names: drawn?.milestones.map(m => m.name) }).toEqual({ text: GOAL, names: PHASES })
  for (const [at, name] of PHASES.entries()) expect(result).toContain(`- m${at + 1}: ${name} (queued)`)
  expect(personLine).toBe(`Goal: ${GOAL}, 9 milestones`)
})

test('the Status call marks progress on milestones the agent set, and adds, renames, orders, drops or replaces none', () => {
  const s = answered(
    planned(),
    [
      'NEW: working | CSV export | writing rows',
      'SERVES: s1 | m1',
      'DONE: m2 | old notes come over',
      'MILESTONE: queued | Docs written | -',
      'DROP: m9 | later',
      'NEXT: m8',
      'GOAL: Notes 3.1 in beta | working Beta up; queued Beta out',
    ].join('\n'),
    2 * MIN,
  )

  expect(listed(s)).toEqual([
    'm1 Export working',
    'm2 Import done',
    ...PHASES.slice(2).map((name, at) => `m${at + 3} ${name} queued`),
  ])
  expect(statusOf(s).goal?.text).toBe(GOAL)
  expect(statusOf(s).goalRefused?.why).toBe('agent-set')
  expect(goalBlock(statusOf(s), 3 * MIN)).toContain('The agent set these milestones')
  expect(listed(answered(s, 'RETIRE: moved on', 3 * MIN))).toEqual(listed(s))
})

test('a milestone the agent gave as done stays done through a Status line that opens it, and one the Status call closed opens', () => {
  const s = call(
    holding(null),
    { goal: GOAL, milestones: [{ name: 'Export', status: 'done' }, { name: 'Import' }] },
    MIN,
  )
  const closed = answered(s.state, 'DONE: m2 | comes over', 2 * MIN)
  const added = call(
    closed,
    { milestones: [{ id: 'm1', name: 'Export' }, { id: 'm2', name: 'Import' }, { name: 'Search' }] },
    3 * MIN,
  )

  expect(listed(answered(added.state, 'SET: m1 | working | again\nSET: m2 | working | again', 4 * MIN))).toEqual([
    'm1 Export done',
    'm2 Import working',
    'm3 Search queued',
  ])
})

test('a changed list keeps the state and linked work of each milestone it names by id or name, and drops a queued one it leaves out', () => {
  const s = answered(
    planned(),
    'NEW: working | CSV export | writing rows\nSERVES: s1 | m1\nDONE: m2 | comes over',
    2 * MIN,
  )
  const changed = call(
    s,
    {
      milestones: [
        { id: 'm2', name: 'Old notes imported' },
        { name: 'export' },
        { name: 'Offline' },
        ...phases(PHASES.slice(2, 8)),
      ],
    },
    3 * MIN,
  )

  expect(listed(changed.state)).toEqual([
    'm2 Old notes imported done',
    'm1 export working',
    'm10 Offline queued',
    ...PHASES.slice(2, 8).map((name, at) => `m${at + 3} ${name} queued`),
    'm9 Launch dropped',
  ])
  expect(statusOf(changed.state).serves).toEqual({ s1: 'm1' })
  expect(statusOf(changed.state).goal?.setAt).toBe(MIN)
  expect(changed.result).toContain('Dropped: "Launch".')
})

test('a list that leaves out finished or started milestones changes nothing and names them, until remove holds their ids', () => {
  const s = answered(
    planned(),
    'NEW: working | CSV export | writing rows\nSERVES: s1 | m1\nDONE: m2 | comes over',
    2 * MIN,
  )
  const rest = phases(PHASES.slice(2))
  const refused = call(s, { milestones: rest }, 3 * MIN)

  expect(refused.state.ledger).toBe(s.ledger)
  expect(refused.result).toContain('Not set: the list leaves out "Export", "Import"')
  expect(refused.result).toContain('- m3: Search (queued)')
  expect(listed(call(s, { milestones: rest, remove: ['m1', 'm2'] }, 3 * MIN).state).slice(-2)).toEqual([
    'm1 Export dropped',
    'm2 Import dropped',
  ])
})

test('a Status call that read a milestone before the agent dropped it does not bring it back', () => {
  const dropped = call(planned(), { milestones: phases(PHASES.slice(0, 8)) }, 2 * MIN).state

  for (const line of ['SET: m9 | working | tag list', 'DONE: m9 | shipped', 'MILESTONE: working | Launch | soon'])
    expect(listed(answered(dropped, line, 3 * MIN))).toEqual(listed(dropped))
})

test('another goal keeps the milestones named again, finished ones too, and the answer names those it leaves out', () => {
  const s = answered(
    planned(),
    'NEW: working | CSV export | writing rows\nSERVES: s1 | m1\nDONE: m2 | comes over\nDONE: m3 | finds notes',
    2 * MIN,
  )
  const other = call(s, { goal: 'Sync rewritten', milestones: phases(['Import', 'Export', 'Offline']) }, 3 * MIN)

  expect(listed(other.state)).toEqual(['m2 Import done', 'm1 Export working', 'm10 Offline queued'])
  expect(statusOf(other.state).serves).toEqual({ s1: 'm1' })
  expect(other.result).toContain('Dropped: "Search", "Tags"')
})

test('once the goal the agent set is met, the Status call may add a milestone or drop one', () => {
  const two = [
    { name: 'Beta up', status: 'done' },
    { name: 'Beta out', status: 'done' },
  ]
  const met = call(holding(null), { goal: 'Beta shipped', milestones: two }, MIN).state

  expect(statusOf(met).goal?.metAt).toBe(MIN)
  expect(listed(answered(met, 'MILESTONE: working | Docs written | drafting', 2 * MIN))).toContain(
    'm3 Docs written working',
  )
})

test('milestones dropped over many changes do not pile up', () => {
  let s = planned()
  for (let at = 0; at < 6; at++)
    s = call(s, { milestones: phases(PHASES.map(name => `${name} ${at}`)) }, (at + 2) * MIN).state

  expect(statusOf(s).milestones.length).toBe(9 + 12)
})

test('nine approved phases go under a goal the person typed, whose words change only when they asked', () => {
  const typed = holding(setTypedGoal(EMPTY_SESSION_STATUS, 'Ship the notes app', MIN))
  const under = call(typed, { milestones: phases() }, 2 * MIN)
  const refused = call(typed, { goal: GOAL, milestones: phases() }, 2 * MIN)
  const asked = call(typed, { goal: GOAL, milestones: phases(), user_asked: true }, 2 * MIN)

  expect(statusOf(under.state).goal).toMatchObject({
    text: 'Ship the notes app',
    source: 'typed',
    isAwaitingMilestones: false,
  })
  expect(listed(under.state)).toEqual(PHASES.map((name, at) => `m${at + 1} ${name} queued`))
  expect(listed(answered(under.state, 'MILESTONE: queued | Docs written | -\nDROP: m9 | later', 3 * MIN))).toEqual(
    listed(under.state),
  )
  expect(refused.state.ledger).toBe(typed.ledger)
  expect(refused.result).toContain('Leave goal out')
  expect(statusOf(asked.state).goal).toMatchObject({ text: GOAL, source: 'agent' })
})

test('the agent may set a replaced goal again, and one the person removed only when they asked for it back', () => {
  const two = [{ name: 'Beta up' }, { name: 'Beta out' }]
  const replaced = call(planned(), { goal: 'Sync rewritten', milestones: two }, 2 * MIN).state
  const removed = holding(removeGoal(statusOf(planned()), 2 * MIN))
  const again = { goal: GOAL, milestones: phases() }

  expect(statusOf(call(replaced, again, 3 * MIN).state).goal?.text).toBe(GOAL)
  expect(call(removed, again, 3 * MIN).state.ledger).toBe(removed.ledger)
  expect(call(removed, { milestones: phases() }, 3 * MIN).result).toContain('the user removed the goal')
  expect(call(removed, { goal: 'Store release', milestones: two }, 3 * MIN).state.ledger).toBe(removed.ledger)
  expect(statusOf(call(removed, { ...again, user_asked: true }, 3 * MIN).state).goal?.text).toBe(GOAL)
})

test('a list with too few, too many, unnamed or repeated milestones, an unknown id or no goal changes nothing and says what to fix', () => {
  const blank = holding(null)
  const s = planned()
  const cases: [Session, Record<string, unknown>, string][] = [
    [blank, { goal: GOAL, milestones: phases(['Export']) }, 'needs 2 to 12'],
    [
      blank,
      { goal: GOAL, milestones: Array.from({ length: 13 }, (_, at) => ({ name: `Part ${at}` })) },
      'Group phases',
    ],
    [blank, { goal: GOAL, milestones: [{ name: 'Export' }, { name: ' ' }] }, 'milestone 2 has no name'],
    [blank, { goal: GOAL, milestones: phases(['Export', 'export']) }, 'repeats'],
    [blank, { goal: GOAL, milestones: [{ name: 'Export', status: 'blocked' }, { name: 'Import' }] }, '"blocked"'],
    [blank, { milestones: phases() }, 'Give goal as well'],
    [s, { milestones: [...phases(), { id: 'm40', name: 'Docs' }] }, 'm40'],
  ]
  for (const [at, args, words] of cases) {
    const r = call(at, args, 2 * MIN)
    expect(r.state.ledger).toBe(at.ledger)
    expect(r.result).toContain(words)
  }
})

const LEFT_AT = 2 * MIN + GOAL_HELD_MS
const otherWork = Array.from({ length: GOAL_LEFT_SUBJECTS }, (_, at) => `NEW: working | Site page ${at} | drafting`)
const leftBehind = (s: Session) =>
  answered(s, otherWork.map((line, at) => `${line}\nSERVES: s${at + 1} | -`).join('\n'), LEFT_AT)
const prompted = (s: Session, now: number) => notePrompt(CLAUDE_CODE, s, 'Go on', false, null, true, now)
const outOfDate = (notes: string[]) => notes.filter(note => note.includes('look out of date'))

test('the agent reads once that the work left its milestones, and the Status call may replace them after a reply that changes nothing', () => {
  const s = leftBehind(planned())
  const first = prompted(s, LEFT_AT + MIN)
  const second = prompted(first.state, LEFT_AT + 2 * MIN)
  const released = endTurn(CLAUDE_CODE, second.state, 'The site page is up.', false)

  expect(outOfDate(prompted(planned(), LEFT_AT + MIN).notes)).toEqual([])
  expect(outOfDate(first.notes)).toHaveLength(1)
  expect(outOfDate(first.notes)[0]).toContain('mcp__inbox__set_milestones')
  expect(outOfDate(second.notes)).toEqual([])
  expect(statusOf(first.state).goal?.source).toBe('agent')
  for (const queuesEmptyReply of [false, true])
    expect(statusOf(endTurn(CLAUDE_CODE, second.state, '', false, { queuesEmptyReply })).goal?.source).toBe('agent')
  expect(statusOf(released).goal).toMatchObject({ text: GOAL, source: 'inferred' })
  const next = 'GOAL: New site live | working Pages drafted; queued Site published'
  expect(statusOf(answered(released, next, LEFT_AT + 3 * MIN)).goal?.text).toBe('New site live')
})

test('milestones the agent sends again after it read that note stay its own, and a typed goal stays typed when they do not', () => {
  const told = prompted(leftBehind(planned()), LEFT_AT + MIN).state
  const kept = endTurn(CLAUDE_CODE, call(told, { milestones: phases() }, LEFT_AT + 2 * MIN).state, 'It stands.', false)
  const typed = holding(setTypedGoal(EMPTY_SESSION_STATUS, 'Ship the notes app', MIN))
  const under = leftBehind(call(typed, { milestones: phases() }, MIN).state)
  const left = endTurn(CLAUDE_CODE, prompted(under, LEFT_AT + MIN).state, 'The site page is up.', false)

  expect(statusOf(kept).goal?.source).toBe('agent')
  expect(outOfDate(prompted(kept, LEFT_AT + 3 * MIN).notes)).toEqual([])
  expect(statusOf(left).goal).toMatchObject({ text: 'Ship the notes app', source: 'typed' })
  expect(listed(answered(left, 'DROP: m9 | later', LEFT_AT + 3 * MIN)).at(-1)).toBe('m9 Launch dropped')
})

test('milestones the agent set are still its own after a save and a load', () => {
  const s = prompted(
    leftBehind(
      call(holding(null), { goal: GOAL, milestones: [{ name: 'Export', status: 'done' }, { name: 'Import' }] }, MIN)
        .state,
    ),
    LEFT_AT + MIN,
  ).state
  const loaded = upgradeSession(JSON.parse(JSON.stringify(s)))

  expect(statusOf(loaded).goal).toEqual(statusOf(s).goal)
  expect(statusOf(loaded).milestones).toEqual(statusOf(s).milestones)
})
