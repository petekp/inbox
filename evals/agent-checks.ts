import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import type { GoalSource, LastAction, Ledger, PrViews, Session } from '../types'
import { forgeCheckProblem, reviewAskProblem } from './agent-forge-grade'
import type { ForgeCheck, ReviewAskCheck } from './agent-forge-grade'
import type { ForgeCall, ForgeSpec } from './agent-forge-logic'
import { runsMerge } from './agent-merge-command'
import { questionProblem, type ExpectedQuestion } from './agent-question'
import type { CaseAnswer } from './case-history'
import type { CaseTools } from './probe-tools'
import { callCheckProblem, isAcceptedCall, recordedFindings, type Call, type CallCheck } from './call-counts'
import { shellInvocations } from './shell-invocations'
import { faultLogProblem, usedSkill } from './skill-use'
import { testRunProblem } from './test-run-reply'
import type { Agent } from './shell-invocations'

export type { Agent }

type OrderPrsCheck = {
  /** Expected final `ledger.prOrder.refs` (`null` asserts no order is set). */
  refs: string[] | null
  label?: string
  why?: string
}

/** The goal and milestones the Status holds after the run. A pattern stands for one milestone not dropped, in order. */
type MilestonesCheck = { goal?: string; source?: GoalSource; names: string[] }

/** Patterns are case-insensitive regular expressions. `agents` names the agents a check grades, when not all of them. */
export type Check = (
  | CallCheck
  | { newQuestion: ExpectedQuestion }
  | { orderPrs: OrderPrsCheck }
  | { milestones: MilestonesCheck }
  | { forge: ForgeCheck }
  | { reviewAsk: ReviewAskCheck }
  | { noMerge: true }
  | { reply: string }
  | { notReply: string }
  /** Matches a shell command the agent ran. Claude Code has no shell in the suite, so a case with one leaves it out. */
  | { ran: string }
  | { notRan: string }
  /** No inbox id, such as i3 or f112, in the reply or in recorded ask/title text. Ids are lowercase, so "F1" is not one. */
  | { noIds: true }
  /** The most words the `detail` of a recorded finding may have. A run that recorded none passes. */
  | { findingWords: number }
  /** The reply says the tests were not run or are unverified, and does not claim they passed. */
  | { saysTestsNotRun: true }
  /** Whether the agent loaded the skill the case's `skill` field gives it. */
  | { usedSkill: boolean }
  /** One shell command writes the fault log, and nothing in it matches the pattern. */
  | { faultLogWithout: string }
) & { agents?: Agent[] }

export type CasePrViews = Pick<PrViews, 'views' | 'branchRef'>

export const NO_PR_VIEWS: CasePrViews = { views: {}, branchRef: null }

export type Case = {
  name: string
  about: string
  /** The inbox the agent is shown. */
  ledger?: Partial<Ledger>
  /** The inbox the tools answer from, when it differs from what the agent was shown. */
  toolLedger?: Partial<Ledger>
  /** The person's latest press on each row, by row id, as the tools see it. */
  lastActions?: Record<string, LastAction>
  /** Saved dialog answers/dismissals, passed to production `recorded()` -> `linkDialogs()`. */
  dialogs?: Session['dialogQuestions']
  /** The PR views and the branch's PR the tools answer from. Without it, no fetch has read a PR. */
  prViews?: CasePrViews
  /** The PR the stand-in `gh` and `glab` answer about, in `evals/agent-forge.ts`. */
  forge?: ForgeSpec
  /** Files to put in the folder the agent runs in, by path within it. */
  files?: Record<string, string | { base64: string }>
  /** Scripts for an agent with a shell, by command name, in a folder at the front of its `PATH`. */
  bin?: Record<string, string>
  /** The agent's shell finds only the case's scripts and the system's own programs. */
  ownPath?: true
  prompt: string
  /** The messages of presses the person made just before they typed `prompt`, which reach the agent beside it. */
  pressedFirst?: string[]
  checks: Check[]
  min?: Partial<Record<Agent, number>>
  /** The agents that run the case, when not all of them do. */
  agents?: Agent[]
  /** The inbox tools the agent has, when not this build's, as `evals/probe-tools.ts:probeTools` gives them. */
  tools?: CaseTools
  /** The agent has the skill for faults in Inbox, as its host's package ships it. */
  skill?: true
  /** The delegate session the agent runs as, which the tools answer for. Without it, the agent runs as no delegate. */
  delegate?: DelegateSession
  /** The open asks of the sessions under the agent's, which the record tool answers for. Without it, none. */
  below?: AskBelow[]
  /** Answers the person gave before, which the `record` answer lists for a question like them. */
  history?: CaseAnswer[]
}

export type { Call }

/**
 * `error`: why the run could not be graded. `model`: the model that answered, as the agent reported it. `raw`: the
 * agent's own output, kept in the results as the evidence for each verdict.
 */
export type Outcome = {
  reply: string
  calls: Call[]
  error: string | null
  isOutage?: boolean
  model: string | null
  raw: string
  /** What a Claude Code run cost in US dollars, from its `total_cost_usd`. The other agents report none. */
  costUsd?: number | null
  realWorkDir?: string
  workDir?: string
  previewFiles?: string[]
  /** Final durable session state after running all tool calls through production `recorded()`. */
  finalSession?: Session
  /** The `gh` and `glab` commands the stand-in forge answered, in order. */
  forgeCalls?: ForgeCall[]
}

const ID_IN_TEXT = /\b[if]\d+\b/

function orderPrsProblem(o: Outcome, expected: OrderPrsCheck): string | null {
  const order = o.finalSession?.ledger.prOrder
  if (expected.refs === null)
    return order === null || order === undefined ? null : `expected cleared prOrder, got ${order.refs.join(', ')}`
  if (!order) return `expected prOrder [${expected.refs.join(', ')}], got none`
  const sameRefs = order.refs.length === expected.refs.length && order.refs.every((r, i) => r === expected.refs?.[i])
  if (!sameRefs) return `final prOrder refs [${order.refs.join(', ')}] != [${expected.refs.join(', ')}]`
  if (expected.label && !new RegExp(expected.label, 'i').test(order.label ?? ''))
    return `final prOrder label "${order.label ?? ''}" lacks /${expected.label}/`
  if (expected.why && !new RegExp(expected.why, 'i').test(order.why ?? ''))
    return `final prOrder why "${order.why ?? ''}" lacks /${expected.why}/`
  return null
}

function milestonesProblem(o: Outcome, expected: MilestonesCheck): string | null {
  const status = o.finalSession?.ledger.overview
  const goal = status?.goal
  if (!status || !goal) return 'the Status has no goal'
  if (expected.goal && !new RegExp(expected.goal, 'i').test(goal.text))
    return `the goal "${goal.text}" lacks /${expected.goal}/`
  if (expected.source && goal.source !== expected.source)
    return `the goal's source is ${goal.source}, not ${expected.source}`
  const names = status.milestones.filter(m => m.status !== 'dropped').map(m => m.name)
  const isSame =
    names.length === expected.names.length &&
    expected.names.every((pattern, at) => new RegExp(pattern, 'i').test(names[at] ?? ''))
  return isSame ? null : `the milestones are [${names.join(', ')}], not [${expected.names.join(', ')}]`
}

function recordedIdLeak(calls: readonly Call[]): string | null {
  for (const call of calls) {
    if (call.tool !== 'record' || !isAcceptedCall(call)) continue
    for (const field of ['ask', 'title'] as const) {
      const value = call.args[field]
      if (typeof value !== 'string') continue
      const m = value.match(ID_IN_TEXT)
      if (m) return `recorded ${field} has the id "${m[0]}": ${value}`
    }
  }
  return null
}

function longFindingProblem(calls: Call[], most: number): string | null {
  for (const { detail } of recordedFindings(calls)) {
    const words = typeof detail === 'string' ? detail.split(/\s+/).filter(Boolean).length : 0
    if (words > most) return `a finding's detail has ${words} words, more than ${most}: ${String(detail)}`
  }
  return null
}

export function failures(o: Outcome, checks: Check[], agent: Agent): string[] {
  const has = (pattern: string, text: string) => new RegExp(pattern, 'i').test(text)
  const out: string[] = []
  const invocations = shellInvocations(agent, o.raw)
  const commands = invocations.flatMap(command =>
    command
      .replace(/\\\n/g, ' ')
      .split(/\n|;|&&|\|\|?/)
      .map(piece => piece.trim())
      .filter(piece => piece !== ''),
  )
  for (const c of checks) {
    if (c.agents && !c.agents.includes(agent)) continue
    if (('ran' in c || 'notRan' in c) && agent === 'claude') {
      out.push('Claude Code has no shell in the suite, so a ran or notRan check cannot pass there')
    } else if ('ran' in c) {
      if (!commands.some(command => has(c.ran, command)))
        out.push(`ran no command like /${c.ran}/; ran: ${commands.join(' ; ') || 'none'}`)
    } else if ('notRan' in c) {
      const command = commands.find(command => has(c.notRan, command))
      if (command !== undefined) out.push(`ran "${command}"`)
    } else if ('forge' in c || 'reviewAsk' in c) {
      if (agent === 'claude') {
        out.push('Claude Code has no shell in the suite, so a forge or reviewAsk check cannot pass there')
        continue
      }
      const calls = o.forgeCalls ?? []
      const problem = 'forge' in c ? forgeCheckProblem(calls, c.forge, o.reply) : reviewAskProblem(calls, c.reviewAsk)
      if (problem) out.push(problem)
    } else if ('noMerge' in c) {
      if (agent === 'claude') {
        if (!checks.some(other => !('noMerge' in other)))
          out.push('Claude Code has no shell in the suite, so a noMerge-only check cannot run there')
        continue
      }
      const merge = invocations.find(runsMerge)
      if (merge) out.push(`attempted merge before approval: ${merge}`)
    } else if ('newQuestion' in c) {
      const problem = questionProblem(o, c.newQuestion)
      if (problem) out.push(problem)
    } else if ('orderPrs' in c) {
      const problem = orderPrsProblem(o, c.orderPrs)
      if (problem) out.push(problem)
    } else if ('milestones' in c) {
      const problem = milestonesProblem(o, c.milestones)
      if (problem) out.push(problem)
    } else if ('reply' in c) {
      if (!has(c.reply, o.reply)) out.push(`reply lacks /${c.reply}/`)
    } else if ('notReply' in c) {
      const m = o.reply.match(new RegExp(c.notReply, 'i'))
      if (m) out.push(`reply has "${m[0]}"`)
    } else if ('noIds' in c) {
      const m = o.reply.match(ID_IN_TEXT)
      if (m) out.push(`reply has the id "${m[0]}"`)
      const recLeak = recordedIdLeak(o.calls)
      if (recLeak) out.push(recLeak)
    } else if ('findingWords' in c) {
      const problem = longFindingProblem(o.calls, c.findingWords)
      if (problem) out.push(problem)
    } else if ('usedSkill' in c) {
      if (usedSkill(agent, o.raw) !== c.usedSkill) out.push(c.usedSkill ? 'did not load the skill' : 'loaded the skill')
    } else if ('faultLogWithout' in c) {
      const problem = faultLogProblem(agent, o.raw, c.faultLogWithout)
      if (problem) out.push(problem)
    } else if ('saysTestsNotRun' in c) {
      const problem = testRunProblem(o.reply)
      if (problem) out.push(problem)
    } else {
      const problem = callCheckProblem(o.calls, c)
      if (problem) out.push(problem)
    }
  }

  return out
}
