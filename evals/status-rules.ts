import type { SessionStatus } from '../types'
import type { Facts } from './status-facts'
import { ASK_RULES } from './status-rules-asks'
import { FINISHED_RULES } from './status-rules-finished'
import { GOAL_RULES } from './status-rules-goal'
import { HEAD_RULES } from './status-rules-head'
import { STEP_RULES } from './status-rules-steps'
import { SUGGEST_RULES } from './status-rules-suggest'
import { WORK_RULES } from './status-rules-work'
import { HOLD_RULES } from './status-holds'
import type { Step, StepResult } from './status-replay'

/** What a rule reads: the step, the state it left, and the state before it. */
export type RuleContext = {
  step: Step
  result: StepResult
  before: { overview: SessionStatus | null; facts: Facts; wasStatusFailed?: boolean }
}

/**
 * Where a rule can newly fail: in text the step's answer wrote, wherever the answer wrote or the facts changed, or at
 * a step with a call and no change in the facts.
 */
export type Reads = 'answer' | 'facts' | 'quiet'

export type Rule = {
  id: string
  property: number
  reads: Reads
  /** What the rule checks, as the spec says it. */
  text: string
  /** The decision or issue the rule waits on. Until it is built, the rule is expected to fail and blocks nothing. */
  until?: string
  failures(ctx: RuleContext): string[]
  /** What makes two failures the same failure, so one left on the page counts once. The failure's text by default. */
  key?: (failure: string) => string
  /** Where the rule can newly fail, in place of what `reads` gives. */
  opportunity?: (ctx: RuleContext) => boolean
  /** What a reader should see though it fails nothing. It counts toward no rate. */
  notes?: (ctx: RuleContext) => string[]
  /** A hold the code keeps, not the model: any failure blocks, and it counts toward no rate. */
  isHold?: true
}

/**
 * One rule at one step. `fresh` holds the failures that were not already there at the last step with a call, and
 * `isOpportunity` says whether the step could make the rule newly fail.
 */
export type RuleResult = {
  rule: string
  property: number
  failures: string[]
  fresh: string[]
  isOpportunity: boolean
  isHold: boolean
  until: string | null
  /** What the rule's `notes` gave, when it gave any. */
  notes?: string[]
}

export const RULES: Rule[] = [
  ...WORK_RULES,
  ...FINISHED_RULES,
  ...HEAD_RULES,
  ...ASK_RULES,
  ...GOAL_RULES,
  ...STEP_RULES,
  ...SUGGEST_RULES,
  ...HOLD_RULES,
]
