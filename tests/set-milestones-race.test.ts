import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { parseStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { NO_PRS } from '../core/domain/status-prs'
import { appliedStatus } from '../core/runtime/session-status'
import { endTurn } from '../core/runtime/session-turns'
import type { Session } from '../types'
import {
  answered,
  call,
  holding,
  LEFT_AT,
  leftBehind,
  phases,
  planned,
  prompted,
  statusOf,
} from './set-milestones-world'
import { after, MIN } from './status-helpers'

const PROGRESS =
  'NEW: working | CSV export | writing rows\nSERVES: s1 | m1\nDONE: m2 | comes over\nDONE: m3 | finds notes'
const underWay = () => answered(planned(), PROGRESS, 2 * MIN)

function parsed(text: string) {
  const answer = parseStatus(text)
  if (answer === null) throw new Error('the answer could not be read')
  return answer
}

const ended = (s: Session) => endTurn(CLAUDE_CODE, s, 'The site page is up.', false, LEFT_AT + 3 * MIN)

test('an answer that read before a same-goal set_milestones edit applies no stale milestone line', () => {
  const before = underWay()
  const readSetAt = statusOf(before).goal?.setAt ?? null
  const readAgentSetAt = statusOf(before).goal?.agentSetAt ?? null
  const edited = call(
    before,
    {
      milestones: [
        { id: 'm1', name: 'Export', status: 'queued' },
        { id: 'm2', name: 'Import' },
        { id: 'm3', name: 'Search' },
        { id: 'm4', name: 'Tags renamed' },
      ],
    },
    3 * MIN,
  ).state
  const late = parsed(
    [
      'SET: m1 | working | stale note',
      'STEP: m1 | agent | Stale step | stale',
      'NEXT: m4',
      'DONE: m4 | stale',
      'SERVES: s1 | m4',
      'NEW: working | Side fix | started',
    ].join('\n'),
  )
  const viaApply = applyStatus(
    statusOf(edited),
    late,
    4 * MIN,
    new Set(),
    readSetAt,
    null,
    NO_PRS,
    null,
    readAgentSetAt,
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
    readAgentSetAt,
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
    statusOf(edited).goal?.agentSetAt ?? null,
  ).ledger.overview

  expect(statusOf(edited).goal?.setAt).toBe(readSetAt)
  expect(statusOf(edited).goal?.agentSetAt).toBe(3 * MIN)
  for (const out of [viaApply, viaRuntime]) {
    expect(out?.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'working', text: '' })
    expect(out?.milestones.find(m => m.id === 'm1')?.step).toBeUndefined()
    expect(out?.milestones.find(m => m.id === 'm4')).toMatchObject({ name: 'Tags renamed', status: 'queued' })
    expect(out?.serves).toEqual({ s1: 'm1' })
    expect(out?.subjects.map(s => s.name)).toContain('Side fix')
  }
  expect(fresh?.milestones.find(m => m.id === 'm1')).toMatchObject({ status: 'working', text: 'resumed' })
})

test('an answer that read an inferred goal before the agent adopted it with the same words applies no stale milestone line', () => {
  const inferred = holding(
    after(
      null,
      'NEW: working | CSV export | rows\nGOAL: Sync ready | working Export works; queued Import works\nSERVES: s1 | m1',
      MIN,
    ),
  )
  const readSetAt = statusOf(inferred).goal?.setAt ?? null
  const adopted = call(
    inferred,
    { goal: 'Sync ready', milestones: phases(['Export works', 'Import works']) },
    2 * MIN,
  ).state
  const late = parsed('DONE: m1 | stale\nSTEP: m1 | agent | Stale | stale\nSERVES: s1 | m2\nNEXT: m2')
  const out = applyStatus(statusOf(adopted), late, 3 * MIN, new Set(), readSetAt, null, NO_PRS, null, null)

  expect(statusOf(adopted).goal?.setAt).toBe(readSetAt)
  expect(statusOf(adopted).goal?.agentSetAt).toBe(2 * MIN)
  expect(out?.milestones.map(m => `${m.id} ${m.status}`)).toEqual(
    statusOf(adopted).milestones.map(m => `${m.id} ${m.status}`),
  )
  expect(out?.milestones[0]?.step).toBeUndefined()
  expect(out?.serves).toEqual(statusOf(adopted).serves)
})

test('an answer that read a released plan resumes it when work resumes on its milestones', () => {
  const waiting = answered(planned(), 'SET: m1 | waits-on-other | PR in review', 2 * MIN)
  const released = ended(prompted(leftBehind(waiting), LEFT_AT + MIN).state)
  const rAt = statusOf(released).goal?.releasedSetAt ?? null
  const out = applyStatus(
    statusOf(released),
    parsed('SET: m1 | working | PR back in progress'),
    LEFT_AT + 4 * MIN,
    new Set(),
    statusOf(released).goal?.setAt ?? null,
    null,
    NO_PRS,
    rAt,
    null,
  )

  expect(out?.goal?.source).toBe('agent')
  expect(out?.milestones.find(m => m.id === 'm1')?.status).toBe('working')
})
