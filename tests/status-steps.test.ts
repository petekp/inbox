import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { DECIDED_KEPT } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { stepBlocks, stepOf } from '../core/domain/status-steps'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { SessionStatus } from '../types'
import { goal, milestone, overview, subject } from '../evals/replays/builders'

const START = overview({
  head: { title: 'Bird sounds', description: 'Adding bird sounds' },
  subjects: [subject('s1', 'working', 'Sound player', 'no sound yet', -30)],
  goal: goal('Bird sounds in 4.6', -60),
  milestones: [
    milestone('m1', 'working', 'Sound player works', 'under way', -30),
    milestone('m2', 'queued', '4.6 published', 'after the player', -30),
  ],
  nextMilestoneId: 3,
  serves: { s1: 'm1' },
})
const LATER = Date.UTC(2100, 0, 1)

function after(o: SessionStatus, answer: string, now = LATER): SessionStatus {
  const parsed = parseStatus(answer)
  const next = parsed && applyStatus(o, parsed, now, new Set())
  if (!next) throw new Error(`nothing applies from: ${answer}`)
  return next
}

const milestoneOf = (o: SessionStatus, id: string) => {
  const m = o.milestones.find(x => x.id === id)
  if (!m) throw new Error(`no milestone ${id}`)
  return m
}

test('a STEP line keeps who has the step in the order they act, and a dash names nobody', () => {
  const whoFrom = (who: string) =>
    stepOf(milestoneOf(after(START, `STEP: m2 | ${who} | Publish 4.6 | You approve the page`), 'm2'))?.who

  expect(whoFrom('person, then the agent')).toEqual(['person', 'agent'])
  expect(whoFrom('Harbor Audio, then agent')).toEqual(['Harbor Audio', 'agent'])
  expect(whoFrom('you')).toEqual(['person'])
  expect(whoFrom('-')).toEqual([])
  expect(whoFrom('person and agent')).toEqual(['person', 'agent'])
  expect(whoFrom('Harbor and Sons')).toEqual(['Harbor and Sons'])
  expect(whoFrom('both')).toEqual([])
})

test('a STEP line with no work to do is left out, and a field that says there is nothing saves nothing', () => {
  expect(stepOf(milestoneOf(after(START, 'SET: s1 | working | plays a clip\nSTEP: m1 | agent | - | next'), 'm1'))).toBe(
    null,
  )
  expect(stepOf(milestoneOf(after(START, 'STEP: m1 | agent | Play a clip | none'), 'm1'))?.next).toBe('')
  expect(after(START, 'DONE: s1 | plays clips | none').subjects.map(s => s.stillNeeds)).toEqual([undefined])
})

test('a STEP line counts until its milestone changes or closes, and the next prompt marks it as missing', () => {
  const written = after(START, 'STEP: m1 | agent | Play a clip | The clip queue comes next')
  expect(stepBlocks(written)).toEqual([
    '<steps>\nm1 | agent | Play a clip | The clip queue comes next\nm2 | ?\n</steps>',
  ])

  const moved = after(written, 'SET: m1 | waits-on-other | the licence is with Harbor Audio', LATER + 1)
  expect(stepOf(milestoneOf(moved, 'm1'))).toBe(null)
  expect(stepBlocks(moved)).toEqual(['<steps>\nm1 | ?\nm2 | ?\n</steps>'])

  const done = after(written, 'DONE: m1 | plays clips\nDONE: s1 | plays clips', LATER + 1)
  expect(stepBlocks(done)).toEqual(['<steps>\nm2 | ?\n</steps>'])
})

test('a sentence that starts with Step or Decided is no line', () => {
  const answer =
    'SET: s1 | working | plays a clip\nStep: m1 | agent | Play | next\nDecided: keep the icon | it reads well'
  const o = after(START, answer)

  expect(stepOf(milestoneOf(o, 'm1'))).toBe(null)
  expect(o.decided ?? []).toEqual([])
})

test('finished work says what it still needs until a DONE line leaves that out or the work opens again', () => {
  const needing = after(START, 'DONE: s1 | plays clips | arrives with 4.6')
  const needOf = (o: SessionStatus) => o.subjects.map(s => s.stillNeeds)
  expect(needOf(needing)).toEqual(['arrives with 4.6'])
  expect(stepBlocks(needing)).toContain('<not-in>\ns1 | Sound player | arrives with 4.6\n</not-in>')

  expect(needOf(after(needing, 'DONE: s1 | plays clips | needs an app update', LATER + 1))).toEqual([
    'needs an app update',
  ])
  expect(needOf(after(needing, 'DONE: s1 | on the phone', LATER + 1))).toEqual([undefined])
  expect(needOf(after(needing, 'SET: s1 | working | no sound on old phones', LATER + 1))).toEqual([undefined])
})

test('a choice written twice is kept once with its first time, and only the newest choices are kept', () => {
  const once = after(START, 'DECIDED: Clips stop after a minute | Longer ones drained the battery')
  const twice = after(once, 'DECIDED: clips stop after a minute | battery', LATER + 1)
  expect(twice.decided).toEqual([
    { at: LATER, what: 'Clips stop after a minute', why: 'Longer ones drained the battery' },
  ])

  const names = Array.from({ length: DECIDED_KEPT + 2 }, (_, n) => `Choice${n} kept`)
  const many = names.reduce((o, name, n) => after(o, `DECIDED: ${name}`, LATER + n), START)
  expect(many.decided?.map(d => d.what)).toEqual(names.slice(2))
})

test('a saved Status loads with its step lines, choices and unmet needs, and leaves out wrongly shaped ones', () => {
  const saved = after(
    START,
    'DONE: s1 | plays clips | arrives with 4.6\nSTEP: m2 | person | Publish 4.6 | You approve the page\nDECIDED: Clips stop early | battery',
  )
  const loaded = upgradeStatus(JSON.parse(JSON.stringify(saved)))
  expect(loaded?.decided).toEqual(saved.decided)
  expect(loaded?.subjects[0]?.stillNeeds).toBe('arrives with 4.6')
  expect(loaded?.milestones.map(m => m.step)).toEqual(saved.milestones.map(m => m.step))

  const broken = { ...saved, decided: [{ what: 3 }], milestones: saved.milestones.map(m => ({ ...m, step: 'agent' })) }
  const mended = upgradeStatus(JSON.parse(JSON.stringify(broken)))
  expect(mended?.decided ?? []).toEqual([])
  expect(mended?.milestones.map(m => m.step)).toEqual(saved.milestones.map(() => undefined))
})
