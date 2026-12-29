import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { ANTIGRAVITY } from '../antigravity/src/texts'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { goalPressed } from '../core/domain/goal-press'
import { parseStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { NO_PRS } from '../core/domain/status-prs'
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
import { MIN, opsOf, page } from './status-helpers'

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

const wordChanges = (notes: string[]) => notes.filter(note => note.includes('the user changed the goal'))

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

test('work that changed once after the person removed the goal frees the next goal for good, also when nothing is open again', () => {
  const idle = answered(planned(), 'NEW: done | Notes page | up', 2 * MIN)
  const removed = goalPress(idle, 'remove-goal', 3 * MIN)
  const worked = answered(removed, 'NEW: working | Site page | drafting', 4 * MIN)
  const finished = answered(worked, 'DONE: Site page | up', 5 * MIN)
  const site = { goal: 'Company website live', milestones: PARTS }

  expect(call(removed, site, 6 * MIN).result).toContain('until the work changes')
  expect(statusOf(call(finished, site, 6 * MIN).state).goal?.text).toBe('Company website live')
})

test('an answer that read the Status before the person removed the goal does not count as changed work', () => {
  const before = underWay()
  const removed = goalPress(before, 'remove-goal', 3 * MIN)
  const late = applyStatus(
    statusOf(removed),
    { kind: 'ops', ops: opsOf('DONE: s1 | rows written') },
    4 * MIN,
    new Set(),
    statusOf(before).goal?.setAt ?? null,
    null,
  )

  expect(call(holding(late), { goal: 'Company website live', milestones: PARTS }, 5 * MIN).result).toContain(
    'until the work changes',
  )
})

test('a goal removed in an older save stays removed until the work changes', () => {
  const removed = goalPress(underWay(), 'remove-goal', 3 * MIN)
  const { goalRemovedFor: _, ...older } = statusOf(removed)
  const saved = upgradeSession(
    JSON.parse(JSON.stringify({ ...removed, ledger: { ...removed.ledger, overview: older } })),
  )

  expect(call(saved, { goal: 'Company website live', milestones: PARTS }, 4 * MIN).result).toContain(
    'until the work changes',
  )
})

test('the agent reads once that the person edited the words of its goal, with both wordings and the milestones that stayed', () => {
  const edited = goalPress(underWay(), 'type', 3 * MIN, 'Notes v3.0.0 on the web store')
  const first = prompted(upgradeSession(JSON.parse(JSON.stringify(edited))), 4 * MIN)
  const undone = goalPress(edited, 'type', 4 * MIN, GOAL)

  expect(wordChanges(prompted(undone, 5 * MIN).notes)).toEqual([])
  expect(wordChanges(first.notes)).toHaveLength(1)
  expect(wordChanges(first.notes)[0]).toContain(`from "${GOAL}" to "Notes v3.0.0 on the web store"`)
  expect(wordChanges(first.notes)[0]).toContain('- m1: Export (working)')
  expect(wordChanges(prompted(first.state, 5 * MIN).notes)).toEqual([])
  expect(
    wordChanges(prompted(goalPress(underWay(), 'type', 3 * MIN, 'In the store: Notes 3.0'), 4 * MIN).notes),
  ).toEqual([])
})

test('milestones stay the agent’s when the person edits the goal around their release, and the agent reads both notes', () => {
  const during = ended(goalPress(told(), 'type', LEFT_AT + 2 * MIN, 'Notes 3.0 live'))
  const after = goalPress(ended(told()), 'type', LEFT_AT + 4 * MIN, 'Notes 3.0 live')

  for (const edited of [during, after]) {
    const s = answered(edited, 'SET: s1 | working | second page\nDROP: m9 | later', LEFT_AT + 5 * MIN)
    const { notes } = prompted(s, LEFT_AT + 6 * MIN)

    expect(listed(s)).toContain('m9 Launch queued')
    expect(wordChanges(notes)).toHaveLength(1)
    expect(outOfDate(notes)).toHaveLength(1)
  }
})

test('the agent reads of edited words also when a late answer has met the goal, and its new list opens the goal again', () => {
  const s = call(
    holding(null),
    { goal: 'Billing page shipped', milestones: [{ name: 'Tested', status: 'done' }, { name: 'Out' }] },
    MIN,
  ).state
  const met = answered(goalPress(s, 'type', 2 * MIN, 'Settings page shipped'), 'DONE: m2 | out', 3 * MIN)
  const read = prompted(met, 4 * MIN)
  const next = call(read.state, { milestones: phases(['Drawn', 'Tested']), remove: ['m1', 'm2'] }, 5 * MIN).state

  expect(statusOf(met).goal?.metAt).toBe(3 * MIN)
  expect(wordChanges(read.notes)).toHaveLength(1)
  expect(statusOf(next).goal).toMatchObject({ text: 'Settings page shipped', metAt: null })
  expect(listed(next).filter(m => !m.endsWith('dropped'))).toEqual(['m3 Drawn queued', 'm4 Tested queued'])
})

test('an answer that read the milestones before they were released leaves the choice to the answer that read the turn', () => {
  const s = ended(told())
  const { setAt = null } = statusOf(s).goal ?? {}
  const late = applyStatus(
    statusOf(s),
    { kind: 'ops', ops: opsOf('DROP: m9 | later') },
    LEFT_AT + 4 * MIN,
    new Set(),
    setAt,
    null,
    NO_PRS,
    null,
  )
  const resumed = answered(holding(late), 'SET: m1 | working | rows again', LEFT_AT + 5 * MIN)

  expect(listed(holding(late))).toContain('m9 Launch queued')
  expect(statusOf(resumed).goal?.source).toBe('agent')
})

test('released milestones go back to the agent when the turn’s answer has their work waiting outside the session', () => {
  for (const lines of [
    'SET: m1 | waits-on-other | PR in review',
    'NEW: waits-on-other | CSV export | PR in review\nSERVES: CSV export | m1',
  ])
    expect(statusOf(answered(ended(told()), lines, LEFT_AT + 4 * MIN)).goal?.source).toBe('agent')
})

test('released milestones stay the Status call’s, which may set the next goal, when its answer only rewords work that still waits', () => {
  const waiting = answered(planned(), 'SET: m1 | waits-on-other | PR in review', 2 * MIN)
  const released = ended(prompted(leftBehind(waiting), LEFT_AT + MIN).state)
  const lines =
    'SET: m1 | waits-on-other | PR still waits for review\nGOAL: Site live | working Pages drawn; queued Site out'

  expect(statusOf(released).goal?.source).toBe('inferred')
  expect(statusOf(answered(released, lines, LEFT_AT + 4 * MIN)).goal?.text).toBe('Site live')
})

test('released milestones stay the Status call’s when its answer only parks one or folds away other work', () => {
  for (const lines of ['SET: m1 | queued | parked for now', 'DROP: s3 | folded in | s2'])
    expect(statusOf(answered(ended(told()), lines, LEFT_AT + 4 * MIN)).goal?.source).toBe('inferred')
})

test('a goal that swaps one word of a long one takes over no finished milestone by name, and the agent reads which it left out', () => {
  const s = call(
    holding(null),
    {
      goal: 'Notes app for Android live in the store',
      milestones: [{ name: 'Built', status: 'done' }, { name: 'Tested', status: 'done' }, { name: 'Out' }],
    },
    MIN,
  ).state
  const other = { goal: 'Notes app for iPad live in the store', milestones: phases(['Built', 'Tested', 'Out']) }
  const refused = call(s, other, 2 * MIN)

  expect(refused.state.ledger).toBe(s.ledger)
  expect(refused.result).toContain('leaves out "Built", "Tested"')
  expect(
    call(answered(s, 'NEW: queued | Store page | -\nSERVES: Store page | m3', 90_000), other, 2 * MIN).result,
  ).toContain('leaves out "Built", "Tested", "Out"')
  expect(listed(call(s, { ...other, remove: ['m1', 'm2'] }, 2 * MIN).state)).toEqual([
    'm4 Built queued',
    'm5 Tested queued',
    'm6 Out queued',
  ])
})

test('an answer that read the goal before opens nothing under a goal the agent set as finished', () => {
  const before = statusOf(underWay()).goal?.setAt ?? null
  const met = call(
    underWay(),
    { goal: 'Sync rewritten', milestones: PARTS.map(m => ({ ...m, status: 'done' })) },
    3 * MIN,
  ).state
  const late = applyStatus(
    statusOf(met),
    { kind: 'ops', ops: opsOf('MILESTONE: queued | Docs written | -') },
    4 * MIN,
    new Set(),
    before,
  )

  expect(statusOf(met).goal?.metAt).toBe(3 * MIN)
  expect(listed(holding(late))).toEqual(listed(met))
})
