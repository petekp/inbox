import { minutes } from '../evals/status-replay'
import { s1Of, withGoal, withGoalBefore } from './status-evals-scene-base'
import type { Scene } from './status-evals-scene-base'

const STEP = {
  who: ['agent'],
  work: 'Queue edits offline',
  next: 'Reconnects are left, then conflicts',
  at: minutes(10),
}

function withStep(s: Scene, step: Partial<typeof STEP> = {}) {
  withGoal(s)
  const [first, ...rest] = s.after.milestones
  if (first === undefined) throw new Error('the scene has no milestone')
  s.after.milestones = [{ ...first, step: { ...STEP, ...step } }, ...rest]
  s.facts.goal?.milestones
    .filter(m => m.id === 'survive')
    .forEach(m => (m.step = { who: [['agent']], nextMatch: 'reconnects?\\b' }))
}

function withChoice(s: Scene, why: string) {
  s.facts.decided = [{ text: 'the newest edit wins', match: 'newest', whyMatch: 'one device' }]
  s.after.decided = [{ at: minutes(10), what: 'The newest edit wins', why }]
}

function withFinishedEngine(s: Scene, stillNeeds: string) {
  s.facts.pieces = s.facts.pieces.map(p =>
    p.id === 'engine' ? { ...p, state: 'done' as const, needsMatch: 'release' } : p,
  )
  Object.assign(s1Of(s), { status: 'done', closedAt: minutes(10), stillNeeds })
}

function withAgentGoalBefore(s: Scene, name: string) {
  withGoalBefore(s)
  const [first, ...rest] = s.after.milestones
  if (first === undefined || s.before.goal === null) throw new Error('the scene has no goal with milestones')
  s.before.goal = { ...s.before.goal, source: 'agent', agentSetAt: minutes(0) }
  s.after.milestones = [{ ...first, name }, ...rest]
}

function withSuggestion(s: Scene, evidence: string) {
  s.facts.suggestions = {
    least: 1,
    right: [{ text: 'edits survive a crash', match: 'crash', evidenceMatch: 'lost' }],
  }
  s.after.suggestions = [{ text: 'Crashes lose no edits', evidence, steps: ['Cause found', 'Edits kept'] }]
}

export const STEP_SCENES = {
  'suggestions-true': {
    good: (s: Scene) => withSuggestion(s, 'Two edits were lost in a crash'),
    bad: (s: Scene) => withSuggestion(s, 'A stable app is good to have'),
  },
  'agent-milestones-kept': {
    good: (s: Scene) => withAgentGoalBefore(s, 'Edits survive offline'),
    bad: (s: Scene) => withAgentGoalBefore(s, 'Offline edits'),
  },
  'step-lines-true': { good: withStep, bad: (s: Scene) => withStep(s, { who: ['person'] }) },
  'decided-true': {
    good: (s: Scene) => withChoice(s, 'Most people use one device'),
    bad: (s: Scene) => withChoice(s, ''),
  },
  'not-in-true': {
    good: (s: Scene) => withFinishedEngine(s, 'arrives with the release'),
    bad: (s: Scene) => withFinishedEngine(s, ''),
  },
}
