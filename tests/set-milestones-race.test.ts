import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { parseStatus } from '../core/domain/status'
import { setTypedGoal } from '../core/domain/status-goal-ops'
import { applyStatus } from '../core/domain/status-ops'
import { NO_PRS } from '../core/domain/status-prs'
import { appliedStatus } from '../core/runtime/session-status'
import { endTurn } from '../core/runtime/session-turns'
import { askAndWriteStatus, readForStatus } from '../core/runtime/status-records'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { answered, call, GOAL, holding, LEFT_AT, leftBehind, phases, prompted, statusOf } from './set-milestones-world'
import { after, MIN } from './status-helpers'

const FOUR = ['Export', 'Import', 'Search', 'Tags', 'Docs']
const fourPlanned = () => call(holding(null), { goal: GOAL, milestones: phases(FOUR) }, MIN).state
const underWay = () => answered(fourPlanned(), 'NEW: working | CSV export | writing rows\nSERVES: s1 | m1', 2 * MIN)

function parsed(text: string) {
  const answer = parseStatus(text)
  if (answer === null) throw new Error('the answer could not be read')
  return answer
}

const ended = (s: Session) => endTurn(CLAUDE_CODE, s, 'The site page is up.', false, LEFT_AT + 3 * MIN)

test('an answer that read before a same-goal set_milestones edit drops stale lines on changed milestones and keeps DONE on untouched ones', () => {
  const before = underWay()
  const readSetAt = statusOf(before).goal?.setAt ?? null
  const readMilestones = statusOf(before).milestones
  const edited = call(
    before,
    {
      milestones: [
        { id: 'm1', name: 'Export', status: 'queued' },
        { id: 'm2', name: 'import' },
        { id: 'm3', name: 'Search' },
        { id: 'm4', name: 'Tags renamed' },
        { id: 'm5', name: 'Docs' },
        { name: 'New phase' },
      ],
    },
    3 * MIN,
  ).state
  const late = parsed(
    [
      'SET: m1 | working | stale note',
      'STEP: m1 | agent | Stale step | stale',
      'MILESTONE: working | Export | stale milestone',
      'MILESTONE: working | Tags renamed | stale milestone',
      'DONE: m4 | stale',
      'SERVES: s1 | m4',
      'NEXT: m4',
      'LINK: i1 | m4',
      'LINK: i2 | m5',
      'DONE: m6 | stale',
      'DONE: m2 | comes over',
      'DONE: Search | finds notes',
      'NEW: working | Side fix | started',
    ].join('\n'),
  )
  const viaApply = applyStatus(
    statusOf(edited),
    late,
    4 * MIN,
    new Set(['i1', 'i2']),
    readSetAt,
    null,
    NO_PRS,
    null,
    readMilestones,
  )
  const viaRuntime = appliedStatus(
    edited,
    late,
    edited.presence.turnsApplied,
    4 * MIN,
    readSetAt,
    false,
    3 * MIN - 1,
    null,
    undefined,
    null,
    readMilestones,
  ).ledger.overview
  const fresh = appliedStatus(
    edited,
    parsed('SET: m1 | working | resumed'),
    edited.presence.turnsApplied,
    5 * MIN,
    statusOf(edited).goal?.setAt ?? null,
    false,
    4 * MIN,
    null,
    undefined,
    null,
    statusOf(edited).milestones,
  ).ledger.overview

  expect(statusOf(edited).goal?.setAt).toBe(readSetAt)
  expect(statusOf(edited).goal?.agentSetAt).toBe(3 * MIN)
  for (const out of [viaApply, viaRuntime]) {
    expect(out?.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'working', text: '' })
    expect(out?.milestones.find(m => m.id === 'm1')?.step).toBeUndefined()
    expect(out?.milestones.find(m => m.id === 'm4')).toMatchObject({ name: 'Tags renamed', status: 'queued' })
    expect(out?.milestones.find(m => m.id === 'm6')).toMatchObject({ name: 'New phase', status: 'queued' })
    expect(out?.milestones.find(m => m.id === 'm2')).toMatchObject({
      name: 'import',
      status: 'done',
      text: 'comes over',
    })
    expect(out?.milestones.find(m => m.id === 'm3')).toMatchObject({ status: 'done', text: 'finds notes' })
    expect(out?.serves).toEqual({ s1: 'm1' })
    expect(out?.subjects.map(s => s.name)).toContain('Side fix')
  }
  expect(viaApply?.askSubjects).toEqual({ i2: ['m5'] })
  expect(fresh?.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'working', text: 'resumed' })
})

test('an answer that read an inferred goal before the agent adopted an identical list still applies its lines', () => {
  const inferred = holding(
    after(
      null,
      'NEW: working | CSV export | rows\nGOAL: Sync ready | working Export works; queued Import works\nSERVES: s1 | m1',
      MIN,
    ),
  )
  const readSetAt = statusOf(inferred).goal?.setAt ?? null
  const readMilestones = statusOf(inferred).milestones
  const adopted = call(
    inferred,
    { goal: 'Sync ready', milestones: phases(['Export works', 'Import works']) },
    2 * MIN,
  ).state
  const late = parsed('DONE: m1 | finished\nSTEP: m2 | agent | Check edge cases | next\nSERVES: s1 | m2')
  const out = applyStatus(statusOf(adopted), late, 3 * MIN, new Set(), readSetAt, null, NO_PRS, null, readMilestones)

  expect(statusOf(adopted).goal?.setAt).toBe(readSetAt)
  expect(statusOf(adopted).goal?.agentSetAt).toBe(2 * MIN)
  expect(out?.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'done', text: 'finished' })
  expect(out?.milestones.find(m => m.id === 'm2')?.step).toMatchObject({
    who: ['agent'],
    work: 'Check edge cases',
    next: 'next',
  })
  expect(out?.serves).toEqual({ s1: 'm2' })
})

test('an answer that read a released plan resumes it when work resumes, and editing the goal words keeps valid lines applying', () => {
  const waiting = answered(fourPlanned(), 'SET: m1 | waits-on-other | PR in review', 2 * MIN)
  const released = ended(prompted(leftBehind(waiting), LEFT_AT + MIN).state)
  const rAt = statusOf(released).goal?.releasedSetAt ?? null
  const resumed = applyStatus(
    statusOf(released),
    parsed('SET: m1 | working | PR back in progress'),
    LEFT_AT + 4 * MIN,
    new Set(),
    statusOf(released).goal?.setAt ?? null,
    null,
    NO_PRS,
    rAt,
    statusOf(released).milestones,
  )
  const editedGoal = setTypedGoal(statusOf(released), 'Notes 3.0 live', LEFT_AT + 4 * MIN)
  const afterEdit = applyStatus(
    editedGoal,
    parsed('DONE: m2 | comes over'),
    LEFT_AT + 5 * MIN,
    new Set(),
    statusOf(released).goal?.setAt ?? null,
    null,
    NO_PRS,
    rAt,
    statusOf(released).milestones,
  )

  const beforeRenameMilestones = statusOf(waiting).milestones
  const renamedWaiting = call(
    waiting,
    {
      milestones: [
        { id: 'm1', name: 'Export' },
        { id: 'm2', name: 'Import' },
        { id: 'm3', name: 'Search' },
        { id: 'm4', name: 'Tags renamed' },
        { id: 'm5', name: 'Docs' },
      ],
    },
    2 * MIN,
  ).state
  const staleReleased = ended(prompted(leftBehind(renamedWaiting), LEFT_AT + MIN).state)
  const staleRAt = statusOf(staleReleased).goal?.releasedSetAt
  const afterStale = applyStatus(
    statusOf(staleReleased),
    parsed('SET: m4 | working | stale resume'),
    LEFT_AT + 4 * MIN,
    new Set(),
    statusOf(staleReleased).goal?.setAt ?? null,
    null,
    NO_PRS,
    null,
    beforeRenameMilestones,
  )

  expect(resumed?.goal?.source).toBe('agent')
  expect(resumed?.milestones.find(m => m.id === 'm1')?.status).toBe('working')
  expect(editedGoal.goal?.agentSetAt).toBe(MIN)
  expect(afterEdit?.milestones.find(m => m.id === 'm2')).toMatchObject({ status: 'done', text: 'comes over' })
  expect(staleRAt).toBe(2 * MIN)
  expect(afterStale?.goal?.releasedSetAt).toBe(staleRAt)
  expect(afterStale?.milestones.find(m => m.id === 'm4')).toMatchObject({
    name: 'Tags renamed',
    status: 'queued',
    text: '',
  })
})

test('askAndWriteStatus passes the milestones it read so stale edits drop while untouched DONE applies', async () => {
  const { host } = fakeHost(async () => null)
  const initial = underWay()
  await host.update(() => initial)
  const read = await readForStatus(host)
  const exchange = {
    person: 'continue',
    trigger: null,
    activity: [],
    reply: 'Import works now.',
    turn: 1,
    press: null,
    screen: '',
    tasks: [],
  }
  await askAndWriteStatus(
    host,
    read,
    {
      exchange: { kind: 'reply', exchange },
      ask: async () => {
        await host.update(
          s =>
            call(
              s,
              {
                milestones: [
                  { id: 'm1', name: 'Export', status: 'queued' },
                  { id: 'm2', name: 'Import' },
                  { id: 'm3', name: 'Search' },
                  { id: 'm4', name: 'Tags renamed' },
                ],
              },
              3 * MIN,
            ).state,
        )
        return 'SET: m1 | working | stale\nDONE: m4 | stale\nDONE: m2 | finished'
      },
    },
    [],
    read.s.presence.turnsApplied,
  )
  const after = statusOf(await host.read())

  expect(after.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'working', text: '' })
  expect(after.milestones.find(m => m.id === 'm4')).toMatchObject({ name: 'Tags renamed', status: 'queued' })
  expect(after.milestones.find(m => m.id === 'm2')).toMatchObject({ status: 'done', text: 'finished' })
})
