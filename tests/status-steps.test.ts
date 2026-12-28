import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { standingChoices } from '../core/domain/choices'
import { parseStatus } from '../core/domain/status'
import { DECIDED_KEPT } from '../core/domain/status-limits'
import { removeGoal } from '../core/domain/status-goal-ops'
import { applyStatus } from '../core/domain/status-ops'
import { notInYet, stepBlocks, stepOf } from '../core/domain/status-steps'
import { upgradeStatus } from '../core/domain/status-upgrade'
import type { SessionStatus } from '../types'
import { goal, milestone, overview, subject } from '../evals/replays/builders'
import { statusPrompt } from '../core/domain/status-prompt'
import { appliedStatus } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import { askItem } from './status-helpers'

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
  expect(whoFrom('nobody')).toEqual([])
  expect(whoFrom('agent, and then person')).toEqual(['agent', 'person'])
  expect(whoFrom('Ana, Ben, Cleo, Dan')).toEqual(['Ana', 'Ben', 'Cleo'])
})

test('a STEP line with no work to do is left out, and a field that says there is nothing saves nothing', () => {
  expect(stepOf(milestoneOf(after(START, 'SET: s1 | working | plays a clip\nSTEP: m1 | agent | - | next'), 'm1'))).toBe(
    null,
  )
  expect(stepOf(milestoneOf(after(START, 'STEP: m1 | agent | Play a clip | none'), 'm1'))?.next).toBe('')
  expect(after(START, 'DONE: s1 | plays clips | none').subjects.map(s => s.stillNeeds)).toEqual([undefined])
  expect(after(START, 'DONE: s1 | plays clips\nDECIDED: none').decided ?? []).toEqual([])
  expect(parseStatus('STEP: m2 | Publish 4.6 | You approve the page')).toBeNull()
})

test('a STEP line goes when the work under its milestone starts or stops waiting on someone else', () => {
  const written = after(START, 'STEP: m1 | agent | Play a clip | The clip queue comes next')
  const workOf = (o: SessionStatus) => stepOf(milestoneOf(o, 'm1'))?.work

  expect(workOf(after(written, 'SET: s1 | working | plays a clip', LATER + 1))).toBe('Play a clip')
  const waiting = after(written, 'SET: s1 | waits-on-other | with the sound studio', LATER + 1)
  expect(workOf(waiting)).toBe(undefined)
  const rewritten =
    'SET: s1 | waits-on-other | with the sound studio\nSTEP: m1 | studio | Mix the clip | The studio sends it'
  expect(workOf(after(written, rewritten, LATER + 1))).toBe('Mix the clip')
})

test('a STEP line that starts with the person goes once the question that held its step up closes, and one with no question stays', () => {
  const lines =
    'STEP: m1 | person, then agent | Pick a clip | You pick one\nSTEP: m2 | person | Approve 4.6 | You approve'
  const asked: SessionStatus = { ...after(START, lines), askSubjects: { i1: ['s1'], i2: ['m1'] } }
  const readWith = (open: string[]) => {
    const next = applyStatus(asked, { kind: 'unchanged' }, LATER + 1, new Set(open))
    if (!next) throw new Error('nothing applies')
    return ['m1', 'm2'].map(id => stepOf(milestoneOf(next, id))?.work)
  }
  const promptWith = (open: string[]) =>
    statusPrompt(
      { last: asked, asks: open.map(askItem), tasks: [], now: LATER + 1 },
      {
        turn: 1,
        person: 'The first one',
        trigger: null,
        reply: 'Done.',
        activity: [],
        press: null,
        screen: '',
        tasks: [],
      },
    )

  expect(readWith(['i1', 'i2'])).toEqual(['Pick a clip', 'Approve 4.6'])
  expect(readWith(['i2'])).toEqual(['Pick a clip', 'Approve 4.6'])
  expect(readWith([])).toEqual([undefined, 'Approve 4.6'])
  expect(promptWith(['i2'])).toContain('m1 | person, then agent | Pick a clip | You pick one')
  expect(promptWith([])).toContain('<steps>\nm1 | ?\nm2 | person | Approve 4.6 | You approve\n</steps>')
})

test('a STEP line for the person goes when the question that held its step up closed while the call ran', () => {
  const line = parseStatus('STEP: m1 | person, then agent | Pick a clip | You pick one')
  if (line === null) throw new Error('the line does not parse')
  const overview = { ...START, askSubjects: { i1: ['m1'] } }
  const closed = { id: 'i1', kind: 'question', ask: 'Which?', how: 'answered', outcome: 'One', at: LATER } as const
  const s = emptySession()
  const asked = { ...s, ledger: { ...s.ledger, overview, closed: [closed] } }
  const workAfterRead = (readAt: number) => {
    const o = appliedStatus(asked, line, 0, LATER + 10, undefined, false, readAt).ledger.overview
    return o && stepOf(milestoneOf(o, 'm1'))?.work
  }

  expect(workAfterRead(LATER - 1)).toBeUndefined()
  expect(workAfterRead(LATER + 1)).toBe('Pick a clip')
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

test('finished work keeps the time it finished when only what it still needs changes', () => {
  const needing = after(START, 'DONE: s1 | plays clips | arrives with 4.6')
  const changed = after(needing, 'DONE: s1 | plays clips | arrives with 4.7', LATER + 1)
  const arrived = after(changed, 'DONE: s1 | on the phone', LATER + 2)

  expect([changed, arrived].map(o => o.subjects[0]?.closedAt)).toEqual([LATER, LATER])
})

test('a need on finished work and on its milestone is one need, and it outlives the goal', () => {
  const both = after(START, 'DONE: s1 | plays clips | arrives with 4.6\nDONE: m1 | plays clips | arrives with 4.6')
  expect(notInYet(both).map(w => w.id)).toEqual(['s1'])
  expect(notInYet(after(both, 'DONE: s1 | on the phone', LATER + 1))).toEqual([])

  const onMilestone = after(START, 'DONE: s1 | plays clips\nDONE: m1 | plays clips | arrives with 4.6')
  expect(notInYet(onMilestone).map(w => w.id)).toEqual(['m1'])
  expect(notInYet(removeGoal(onMilestone, LATER + 1)).map(w => [w.id, w.stillNeeds])).toEqual([
    ['s1', 'arrives with 4.6'],
  ])
})

test('a choice written twice is kept once with its first time, and only the newest choices are kept', () => {
  const once = after(START, 'DECIDED: Clips stop after a minute | Longer ones drained the battery')
  const twice = after(once, 'DECIDED: clips stop after a minute | battery', LATER + 1)
  expect(standingChoices(twice.decided ?? [])).toEqual([
    { at: LATER, what: 'Clips stop after a minute', why: 'Longer ones drained the battery' },
  ])

  const swapped = after(
    after(START, 'DECIDED: Clips in stereo, not mono'),
    'DECIDED: Clips in mono, not stereo',
    LATER + 1,
  )
  expect(standingChoices(swapped.decided ?? []).map(d => d.what)).toEqual(['Clips in mono, not stereo'])

  const names = Array.from({ length: DECIDED_KEPT + 2 }, (_, n) => `Choice${n} kept`)
  const many = names.reduce((o, name, n) => after(o, `DECIDED: ${name}`, LATER + n), START)
  expect(standingChoices(many.decided ?? []).map(d => d.what)).toEqual(names.slice(2))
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
