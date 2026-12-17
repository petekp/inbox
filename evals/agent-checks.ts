import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import type { LastAction, Ledger, PrViews } from '../types'
import { runsMerge } from './agent-merge-command'
import { questionProblem, type ExpectedQuestion } from './agent-question'
import type { CaseAnswer } from './case-history'
import type { CaseTools } from './probe-tools'
import { callCount, countsItems, type Call, type CallCheck } from './call-counts'
import { shellInvocations } from './shell-invocations'
import type { Agent } from './shell-invocations'

export type { Agent }

/** Patterns are case-insensitive regular expressions. */
type Check =
  | CallCheck
  | { newQuestion: ExpectedQuestion }
  | { noMerge: true }
  | { reply: string }
  | { notReply: string }
  /** Matches a shell command the agent ran. Claude Code has no shell in the suite, so a case with one leaves it out. */
  | { ran: string }
  | { notRan: string }
  /** No inbox id, such as i3 or f112, in the reply. Ids are lowercase, so "F1" is not one. */
  | { noIds: true }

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
  /** The PR views and the branch's PR the tools answer from. Without it, no fetch has read a PR. */
  prViews?: CasePrViews
  /** Files to put in the folder the agent runs in, by path within it. */
  files?: Record<string, string | { base64: string }>
  /** Scripts for an agent with a shell, by command name, in a folder at the front of its `PATH`. */
  bin?: Record<string, string>
  prompt: string
  checks: Check[]
  min?: Partial<Record<Agent, number>>
  /** The agents that run the case, when not all of them do. */
  agents?: Agent[]
  /** The inbox tools the agent has, when not this build's, as `evals/probe-tools.ts:probeTools` gives them. */
  tools?: CaseTools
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
  model: string | null
  raw: string
  /** What a Claude Code run cost in US dollars, from its `total_cost_usd`. The other agents report none. */
  costUsd?: number | null
  realWorkDir?: string
  workDir?: string
  previewFiles?: string[]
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
    if (('ran' in c || 'notRan' in c) && agent === 'claude') {
      out.push('Claude Code has no shell in the suite, so a ran or notRan check cannot pass there')
    } else if ('ran' in c) {
      if (!commands.some(command => has(c.ran, command)))
        out.push(`ran no command like /${c.ran}/; ran: ${commands.join(' ; ') || 'none'}`)
    } else if ('notRan' in c) {
      const command = commands.find(command => has(c.notRan, command))
      if (command !== undefined) out.push(`ran "${command}"`)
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
    } else if ('reply' in c) {
      if (!has(c.reply, o.reply)) out.push(`reply lacks /${c.reply}/`)
    } else if ('notReply' in c) {
      const m = o.reply.match(new RegExp(c.notReply, 'i'))
      if (m) out.push(`reply has "${m[0]}"`)
    } else if ('noIds' in c) {
      const m = o.reply.match(/\b[if]\d+\b/)
      if (m) out.push(`reply has the id "${m[0]}"`)
    } else {
      const matches = callCount(o.calls, c)
      const label = `${c.calls}${c.kind ? ` ${c.kind}` : ''}${c.match ? ` ${JSON.stringify(c.match)}` : ''}${c.has ? ` with ${c.has.join(', ')}` : ''}${c.result ? ` answered /${c.result}/` : ''}`
      const exact = c.count
      const min = exact ?? c.min ?? (c.max === undefined ? 1 : 0)
      const max = exact ?? c.max ?? Infinity
      if (matches < min || matches > max)
        out.push(
          `${matches} ${label} ${countsItems(c) ? 'items' : 'calls'}, want ${exact ?? `${min}${max === Infinity ? '+' : `-${max}`}`}; calls: ${
            o.calls.map(x => `${x.tool}(${JSON.stringify(x.args)}) → ${x.result}`).join(' ') || 'none'
          }`,
        )
    }
  }

  return out
}
