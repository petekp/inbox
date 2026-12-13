import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { setTypedGoal } from '../core/domain/status-goal-ops'
import { GOAL_LEFT_MS, namesOtherVersion } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { statusPrompt } from '../core/domain/status-prompt'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { SessionStatus } from '../types'
import { after, NO_ASKS } from './status-helpers'

const awaitingMilestones = (o: SessionStatus, text: string, at: number): SessionStatus => ({
  ...o,
  goal: { text, setAt: at, metAt: null, was: o.goal?.text ?? null, isAwaitingMilestones: true, source: 'inferred' },
  serves: {},
})

const MIN = 60_000
const GOAL =
  'GOAL: Notes 2.5 in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published'
const WORK = 'NEW: working | Launch crash | fix in review\nNEW: waits-on-other | Widget polish | handed off'
const NEXT = 'GOAL: Notes 2.6 on TestFlight | working Share extension in; queued 2.6 beta up'
const NEW_WORK = 'NEW: working | Share extension | links make notes'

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
const goalBlock = (o: SessionStatus, now: number) =>
  /<goal>\n([\s\S]*?)\n<\/goal>/.exec(statusPrompt({ last: o, asks: [], tasks: [], now }, exchange))?.[1] ?? null

/** The goal with the crash fix under Cleanup done and the widget polish under Widgets in, both milestones open. */
const linked = (): SessionStatus => after(null, `${WORK}\n${GOAL}\nSERVES: s1 | m2\nSERVES: s2 | m3`, 20 * MIN)

/**
 * The shape that stuck a session: both served milestones done while their subjects stay open, the last milestone
 * queued with no work, and the last progress under GOAL_LEFT_MS ago.
 */
const stuck = (): SessionStatus => after(linked(), 'DONE: m2 | crash fix merged\nDONE: m3 | widgets landed', 30 * MIN)

test('a done milestone holds nothing: open work linked to it neither keeps the goal nor blocks a new one', () => {
  const o = stuck()
  const soon = 30 * MIN + 24 * MIN
  const later = 30 * MIN + GOAL_LEFT_MS

  expect(o.subjects.map(s => s.status)).toEqual(['working', 'waits-on-other'])
  expect(after(o, 'RETIRE: moved on', soon).goal).not.toBeNull()
  expect(goalBlock(after(o, 'RETIRE: moved on', soon), soon)).toBe(
    'Notes 2.5 in the store\nRETIRE refused: the work has not left the goal: it moved 24m ago. When its outcome happened, write DONE for each open milestone instead, so it is met. Else write RETIRE once this line says no work for a time.',
  )
  expect(goalBlock(o, later)).toBe('Notes 2.5 in the store (no work for 30m)')
  expect(after(o, 'RETIRE: moved on', later)).toMatchObject({ goal: null, milestones: [], serves: {} })
  expect(after(o, `${NEW_WORK}\n${NEXT}`, later).goal?.text).toBe('Notes 2.6 on TestFlight')
  expect(after(linked(), 'RETIRE: moved on', later).goal?.text).toBe('Notes 2.5 in the store')
})

test('the outcome happened: DONE on the last open milestones meets the goal in that answer, and a GOAL may follow at once', () => {
  const o = stuck()
  const soon = 30 * MIN + 3 * MIN
  const met = after(o, 'DONE: m4 | live in the store', soon)
  const next = after(o, `DONE: m4 | live in the store\n${NEW_WORK}\n${NEXT}`, soon)

  expect(met.goal?.metAt).toBe(soon)
  expect(next.goal).toMatchObject({ text: 'Notes 2.6 on TestFlight', was: 'Notes 2.5 in the store', metAt: null })
  expect(after(o, 'DONE: m4 | live in the store\nRETIRE: shipped', soon).goal?.metAt).toBe(soon)
})

test('the goal is met once every milestone left is done, and unmet when one opens again', () => {
  const withGoal = after(
    null,
    'NEW: working | Import | CSV works\nGOAL: Import ready to demo | done Import works; working Error messages; queued Demo script',
    20,
  )
  const met = after(withGoal, 'DONE: m2 | named\nDROP: m3 | not needed', 30)
  const reopened = after(met, 'SET: m1 | working | broke on Excel', 40)

  expect(met.goal?.metAt).toBe(30)
  expect(after(met, 'SET: s1 | working | XLSX next', 35).goal?.metAt).toBe(30)
  expect(reopened.goal?.metAt).toBeNull()
})

test('a milestone an open ask holds up, itself or through a subject that serves it, is not done: a DONE for it changes nothing, one saved done opens again with no text, and a DONE applies once the ask closes', () => {
  const asks = new Set(['i1'])
  const withGoal = after(
    null,
    'NEW: working | Import | CSV works\nGOAL: Import ready to demo | done Import works; working Error messages; queued Demo script',
    20,
  )
  const held = after(withGoal, 'SERVES: s1 | m2\nLINK: i1 | s1', 30, asks)
  const early = after(held, 'DONE: m2 | named\nDONE: m3 | written', 40, asks)
  const saved = {
    ...held,
    milestones: held.milestones.map(m => (m.id === 'm2' ? { ...m, status: 'done' as const, closedAt: 35 } : m)),
  }
  const loaded = applyStatus(saved, parseStatus('NO CHANGE')!, 50, asks)
  const answered = after(early, 'DONE: m2 | named', 60)
  const replaced = after(
    held,
    'DONE: m2 | named\nDONE: m3 | written\nGOAL: Export ready | working Export works; queued Export docs',
    45,
    asks,
  )
  const direct = after(
    after(withGoal, 'SERVES: s1 | m2\nLINK: i1 | m2', 30, asks),
    'DONE: s1 | named\nSET: m2 | working | wording left',
    40,
    asks,
  )
  const typed = after(
    setTypedGoal(after(null, 'NEW: working | Import | CSV works\nLINK: i1 | s1', 10, asks), 'Ship import', 15),
    'GOAL: Ship import | done Import works; working Errors\nSERVES: s1 | Import works',
    20,
    asks,
  )
  const m2 = (o: SessionStatus | null) => o?.milestones.find(m => m.id === 'm2')

  expect(m2(early)).toEqual(m2(held))
  expect(early.goal?.metAt).toBeNull()
  expect(m2(loaded)).toMatchObject({ status: 'working', text: '', changedAt: 50, closedAt: null })
  expect(m2(answered)?.status).toBe('done')
  expect(answered.goal?.metAt).toBe(60)
  expect(replaced.goal?.text).toBe('Import ready to demo')
  expect(m2(direct)).toMatchObject({ status: 'working', text: 'wording left' })
  expect(typed.milestones.map(m => [m.name, m.status])).toEqual([
    ['Import works', 'working'],
    ['Errors', 'working'],
  ])
})

test('a GOAL applies in the answer whose subject DONE closes the goal’s last milestone', () => {
  const o = after(
    linked(),
    'DONE: m2 | merged\nDONE: m3 | landed\nNEW: working | Store release | in review\nSERVES: s3 | m4',
    30 * MIN,
  )
  const soon = 30 * MIN + 5 * MIN
  const next = after(o, `DONE: s3 | live in the store\n${NEW_WORK}\n${NEXT}`, soon)

  expect(next.goal).toMatchObject({ text: 'Notes 2.6 on TestFlight', was: 'Notes 2.5 in the store' })
  expect(next.milestones.map(m => m.name)).toEqual(['Share extension in', '2.6 beta up'])
  expect(after(o, `${NEW_WORK}\n${NEXT}`, soon).goal?.text).toBe('Notes 2.5 in the store')
})

test('each refused GOAL or RETIRE line is saved with why, the next call reads it as it stands then, and the next answer clears it', () => {
  const o = linked()
  const at = 25 * MIN
  const open = after(o, 'RETIRE: moved on', at)
  const typed = after(setTypedGoal(o, 'Ship 2.5 with sync', at), 'MILESTONE: queued | 2.5 live | not started', at + MIN)
  const met = after(
    o,
    'DONE: m2 | merged\nDONE: m3 | landed\nDONE: m4 | live\nDONE: s1 | merged\nDONE: s2 | landed',
    at,
  )
  const line = (text: string, now = at) => goalBlock(after(o, text, now), now)?.split('\n')[1] ?? null

  expect(open.goalRefused).toEqual({ line: 'retire', why: 'work-open' })
  expect(goalBlock(open, at)?.split('\n')[1]).toBe(
    "RETIRE refused: the goal's work is still open: Launch crash, Widget polish. In the same answer, close that work with DONE or DROP, or write SERVES to - for work the goal does not need, then write RETIRE again.",
  )
  expect(goalBlock(after(open, 'DONE: s1 | merged\nDROP: s2 | handed off', at + MIN), at + MIN)).toBe(
    'Notes 2.5 in the store',
  )
  expect(line(`${NEW_WORK}\n${NEXT}`)).toBe(
    "GOAL refused: the goal's work is still open: Launch crash, Widget polish. In the same answer, close that work with DONE or DROP, or write SERVES to - for work the goal does not need, then write GOAL again. When the person cut part of the goal's outcome, write GOAL for the new outcome instead: name again in the same words each milestone it keeps, and write SERVES to - for the work of each milestone it leaves out.",
  )
  expect(line(`${NEW_WORK}\nGOAL: Notes 2.6 on TestFlight | working Share extension in`)).toBe(
    'GOAL refused: a goal needs 2 to 5 milestones.',
  )
  expect(
    line('NEW: working | Share extension | links make notes\nGOAL: 2.5 notes in the store | queued A; queued B'),
  ).toBe('GOAL refused: it restates the goal, the goal before it, or a removed goal.')
  expect(
    line(
      'DONE: s1 | merged\nDONE: s2 | landed\nDONE: m2 | merged\nDONE: m3 | landed\nDONE: m4 | live\nRETIRE: shipped',
    ),
  ).toBe('RETIRE refused: the goal is met. It stays until GOAL sets the next one.')
  expect(after(met, NEXT, at + MIN).goal?.text).toBe('Notes 2.6 on TestFlight')
  expect(
    after(met, 'GOAL: Store release finished | done Review passed; done Build uploaded', at + MIN).goalRefused,
  ).toEqual({
    line: 'goal',
    why: 'no-work',
  })
  expect(goalBlock(after(typed, 'RETIRE: moved on', at + 2 * MIN), at + 2 * MIN)?.split('\n')[1]).toBe(
    'RETIRE refused: the person typed this goal, so it is theirs until it is met.',
  )
  expect(applyStatus(open, parseStatus('NO CHANGE')!, at + MIN, NO_ASKS)?.goalRefused).toBeNull()
  expect(after(open, 'SET: s1 | working | fix landed', at + MIN).goalRefused).toBeNull()
  expect(after(stuck(), `DONE: m4 | live\n${NEW_WORK}\n${NEXT}`, 35 * MIN).goalRefused).toBeNull()
})

test('a GOAL line does not replace a goal the person typed after a met goal, whichever goal its call read', () => {
  const at = 25 * MIN
  const met = after(
    linked(),
    'DONE: m2 | merged\nDONE: m3 | landed\nDONE: m4 | live\nDONE: s1 | merged\nDONE: s2 | landed',
    at,
  )
  const typed = setTypedGoal(met, 'Ship the iPad app', at + MIN)

  for (const readSetAt of [met.goal!.setAt, typed.goal!.setAt]) {
    const o = applyStatus(typed, parseStatus(`${NEW_WORK}\n${NEXT}`)!, at + 2 * MIN, NO_ASKS, readSetAt)

    expect({ readSetAt, goal: o?.goal?.text, refused: o?.goalRefused }).toEqual({
      readSetAt,
      goal: 'Ship the iPad app',
      refused: { line: 'goal', why: 'typed' },
    })
  }
})

test('a refusal for work that moved shows only while the work has not left the goal', () => {
  const o = after(stuck(), 'RETIRE: moved on', 30 * MIN + 24 * MIN)
  const later = 30 * MIN + GOAL_LEFT_MS

  expect(o.goalRefused).toEqual({ line: 'retire', why: 'moved' })
  expect(goalBlock(o, later)).toBe('Notes 2.5 in the store (no work for 30m)')
})

test('an inferred goal a saved Status holds before its milestones is not read as left however long ago it was set', () => {
  const met = after(
    linked(),
    'DONE: m2 | merged\nDONE: m3 | landed\nDONE: m4 | live\nDONE: s1 | merged\nDONE: s2 | landed',
    20 * MIN,
  )
  const taken = awaitingMilestones(met, 'Notes 2.6 on TestFlight', 21 * MIN)
  const later = 21 * MIN + 51 * MIN

  expect(taken.goal).toMatchObject({ text: 'Notes 2.6 on TestFlight', source: 'inferred', isAwaitingMilestones: true })
  expect(goalBlock(taken, later)).toBe('Notes 2.6 on TestFlight (just set)')
  expect(after(taken, 'RETIRE: moved on', later).goal?.text).toBe('Notes 2.6 on TestFlight')
})

test('a goal still waiting for its milestones after a Status call read it can be read as left, and retired', () => {
  const met = after(
    linked(),
    'DONE: m2 | merged\nDONE: m3 | landed\nDONE: m4 | live\nDONE: s1 | merged\nDONE: s2 | landed',
    20 * MIN,
  )
  const read = { ...awaitingMilestones(met, 'Notes 2.6 on TestFlight', 21 * MIN), lastCallReadAt: 22 * MIN }
  const later = 21 * MIN + 51 * MIN

  expect(read.goal?.isAwaitingMilestones).toBe(true)
  expect(goalBlock(read, later)).toBe('Notes 2.6 on TestFlight (just set, no work for 51m)')
  expect(after(read, 'RETIRE: moved on', later).goal).toBeNull()
})

test('a SERVES line whose subject names another version than its milestone links it under none', () => {
  const o = after(
    linked(),
    'NEW: working | 2.6 beta | share extension in\nNEW: working | iPad crash | fix in review',
    25 * MIN,
  )
  const served = after(o, 'SERVES: s3 | m4\nSERVES: s4 | m4', 26 * MIN)
  const same = after(o, 'NEW: working | 2.5 beta | signed\nSERVES: 2.5 beta | m4\nSERVES: s3 | m2', 26 * MIN)

  expect(served.serves).toMatchObject({ s3: 'none', s4: 'm4' })
  expect(same.serves).toMatchObject({ s5: 'm4', s3: 'm2' })
})

test('a version written 2.5.0 is the version 2.5, so work named either way links to the milestone', () => {
  const o = after(
    linked(),
    'NEW: working | Release 2.5.0 build | signed\nNEW: working | iPad crash | fix in review',
    25 * MIN,
  )

  expect(namesOtherVersion('Release 2.5.0', '2.5 in the store')).toBe(false)
  expect(namesOtherVersion('0.3 shipped', '0.3.0 release notes')).toBe(false)
  expect(namesOtherVersion('2.5.1 beta', '2.5 published')).toBe(true)
  expect(after(o, 'SERVES: s3 | m4', 26 * MIN).serves).toMatchObject({ s3: 'm4' })
})

test('a saved refusal loads when it is well formed, and as none otherwise, and a typed goal clears one', () => {
  const saved = { ...stuck(), goalRefused: { line: 'retire', why: 'moved' } }

  expect(upgradeStatus(saved)?.goalRefused).toEqual({ line: 'retire', why: 'moved' })
  expect(upgradeStatus({ ...saved, goalRefused: { line: 'retire', why: 'tired' } })?.goalRefused).toBeNull()
  expect(upgradeStatus({ ...saved, goalRefused: undefined })?.goalRefused).toBeNull()
  expect(setTypedGoal(upgradeStatus(saved)!, 'Ship 2.6 with sharing', 40 * MIN).goalRefused).toBeNull()
})

test('a saved link from a subject to a milestone of another version loads as none, so the goal it held comes unstuck', () => {
  const o = after(stuck(), 'NEW: working | 2.6 beta | share extension in', 31 * MIN)
  const saved = { ...o, serves: { ...o.serves, s3: 'm4' } }
  const loaded = upgradeStatus(saved)!
  const later = 31 * MIN + GOAL_LEFT_MS

  expect(loaded.serves).toMatchObject({ s3: 'none' })
  expect(goalBlock(loaded, later)).toBe('Notes 2.5 in the store (no work for 31m)')
  expect(after(loaded, 'RETIRE: moved on', later).goal).toBeNull()
})

test('a GOAL that cuts part of an inferred goal replaces it while its work is open, and the kept milestones keep their work', () => {
  const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
  const at = 25 * MIN
  const cut = 'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; queued Web release live'
  const revised = after(o, `${cut}\nSERVES: s2 | -`, at)
  const cleanup = revised.milestones.find(m => m.name === 'Cleanup done')!

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 on the web', was: 'Notes 2.5 in the store', setAt: at })
  expect(revised.milestones.map(m => m.name)).toEqual(['Sync fixed', 'Cleanup done', 'Web release live'])
  expect(cleanup).toMatchObject({ text: 'crash fix in review' })
  expect(revised.serves).toEqual({ s1: cleanup.id, s2: 'none' })
  expect(after(o, cut, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(goalBlock(after(o, cut, at), at)?.split('\n')[1]).toBe(
    "GOAL refused: it leaves this open work with no open milestone: Widget polish. If the person cut that work's milestone, write GOAL again with SERVES: s2 | - in the same answer. If that work is done, write DONE for it, then GOAL again. Else keep the goal and write no GOAL.",
  )
  expect(upgradeStatus(after(o, cut, at))?.goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, `${cut}\nSERVES: s2 | Cleanup done`, at).serves).toEqual({ s1: cleanup.id, s2: cleanup.id })
})

test('a GOAL that cuts part of an inferred goal places work by the id of a kept milestone', () => {
  const o = after(linked(), 'SET: m2 | working | crash fix in review', 22 * MIN)
  const at = 25 * MIN
  const cut =
    'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; queued Web release live; queued 2.5 published'
  const revised = after(o, `${cut}\nSERVES: s2 | m2\nNEXT: m4`, at)
  const cleanup = revised.milestones.find(m => m.name === 'Cleanup done')
  if (!cleanup) throw new Error('the revised goal lost a milestone it names')

  expect(revised.goal).toMatchObject({ text: 'Notes 2.5 on the web', setAt: at })
  expect(revised.serves).toEqual({ s1: cleanup.id, s2: cleanup.id })
  expect(revised.milestones.filter(m => m.status === 'queued').map(m => m.name)).toEqual([
    '2.5 published',
    'Web release live',
  ])
})

test('a milestone the GOAL line names dropped is cut and holds no work, and one it names done or the answer finished is not cut', () => {
  const o = linked()
  const at = 25 * MIN
  const dropped =
    'GOAL: Notes 2.5 on the web | done Sync fixed; working Cleanup done; dropped Widgets in; queued 2.5 published'
  const revised = after(o, `${dropped}\nSERVES: s2 | -`, at)
  const finished = 'GOAL: Notes 2.5 shipped | working Widgets in; queued 2.5 published; queued Launch post'
  const doneNamed = 'GOAL: Notes 2.5 on the web | done Cleanup done; queued Widgets in; queued Web release live'

  expect(revised.goal?.text).toBe('Notes 2.5 on the web')
  expect(revised.serves).toEqual({ s1: revised.milestones.find(m => m.name === 'Cleanup done')!.id, s2: 'none' })
  expect(after(o, dropped, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, `DONE: s1 | merged\n${finished}`, at).goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect(after(o, `DONE: m2 | merged\n${finished}`, at).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(after(o, doneNamed, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s1'] })
  expect(after(o, `DROP: m4 | cut\n${doneNamed.replace('done Cleanup', 'working Cleanup')}`, at).goal?.text).toBe(
    'Notes 2.5 on the web',
  )
})

test('a GOAL that cuts nothing or names none of the open work does not replace a goal with open work, and one that renames a milestone must send its work to Other work', () => {
  const o = linked()
  const at = 25 * MIN
  const added =
    'GOAL: Notes 2.5 with widgets in the store | done Sync fixed; working Cleanup done; queued Widgets in; queued 2.5 published; queued Tour built'
  const renamed =
    'GOAL: Notes 2.5 on the web | working Cleanup done; queued Widgets shipped\nSERVES: s2 | Widgets shipped'
  const reworded = [
    'GOAL: Notes 2.5 out | working Cleanup done; queued Widgets shipped; queued 2.5 published',
    'SERVES: s1 | Cleanup done',
    'SERVES: s2 | Widgets shipped',
  ].join('\n')
  const unrelated = `${NEW_WORK}\n${NEXT}\nSERVES: s1 | -\nSERVES: s2 | -`
  const typed = { ...o, goal: { ...o.goal!, source: 'typed' as const } }
  const cut = 'GOAL: Notes 2.5 on the web | working Cleanup done; queued Web release live\nSERVES: s2 | -'

  expect(after(o, added, at).goalRefused).toEqual({ line: 'goal', why: 'no-work' })
  expect(after(o, renamed, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, reworded, at).goalRefused).toEqual({ line: 'goal', why: 'work-open', unplaced: ['s2'] })
  expect(after(o, `${NEW_WORK}\n${added}`, at).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(after(o, unrelated, at).goalRefused).toEqual({ line: 'goal', why: 'work-open' })
  expect(after(typed, `${NEW_WORK}\n${cut}`, at).goalRefused).toEqual({ line: 'goal', why: 'typed' })
  expect(after(o, `${cut}\n${cut.replace('the web', 'the web and iPad')}`, at).goal?.text).toBe('Notes 2.5 on the web')
})
