import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import type { Host } from '../core/domain/model-text'
import type { AskBelow } from '../core/domain/ask-match'
import type { DelegateSession } from '../core/remote/hc-terminals'
import { recorded } from '../core/runtime/session-presses'
import { isAgentTool } from '../core/runtime/tools'
import { emptySession } from '../core/view/session-files'
import type { LastAction, Ledger, Session, ToolFields } from '../types'
import type { Call, CasePrViews } from './agent-checks'
import { caseEarlier, type CaseAnswer } from './case-history'

type AgentSessionInit = {
  ledger: Partial<Ledger>
  lastActions: Record<string, LastAction>
  prViews: CasePrViews
  dialogs?: Session['dialogQuestions']
}

/** Builds a durable production `Session` from a case or probe state file, using `upgradeLedger`. */
export function startAgentSession(init: AgentSessionInit, now: number): Session {
  const base = emptySession()
  const views = Object.fromEntries(
    Object.entries(init.prViews.views).map(([ref, v]) => [
      ref,
      { ...v, checks: v.checks ?? [], threads: v.threads ?? [] },
    ]),
  )
  return {
    ...base,
    ledger: upgradeLedger({ ...EMPTY, ...init.ledger } as Ledger),
    lastActions: { ...init.lastActions },
    prViews: { ...base.prViews, views, branchRef: init.prViews.branchRef },
    dialogQuestions: [...(init.dialogs ?? [])],
    presence: { ...base.presence, turnStartedAt: now },
  }
}

/**
 * Runs one tool call on `session` through production `recorded()`, returning the updated durable session and tool
 * answer. Unknown tools return an error answer without changing `session`.
 */
export function applyAgentToolCall(
  host: Host,
  session: Session,
  tool: string,
  args: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  opts: { delegate: DelegateSession | null; history: readonly CaseAnswer[]; below?: readonly AskBelow[] },
): { session: Session; result: string; isError: boolean } {
  if (!isAgentTool(tool)) return { session, result: `Unknown tool: ${tool}`, isError: true }
  const earlier = tool === 'record' ? caseEarlier(opts.history, args, now) : []
  const r = recorded(host, session, tool, args, now, fields, opts.delegate, earlier, opts.below ?? [])
  return { session: r.state, result: r.result, isError: false }
}

/**
 * Replays a sequence of saved `calls` through production `recorded()`, returning the final durable session and the
 * first diverged call (if any recomputed result differed from the saved result).
 */
export function replayAgentCalls(
  host: Host,
  init: AgentSessionInit,
  calls: readonly Call[],
  now: number,
  fields: ToolFields,
  opts: { delegate: DelegateSession | null; history: readonly CaseAnswer[]; below?: readonly AskBelow[] },
): { session: Session; mismatch: string | null } {
  let session = startAgentSession(init, now)
  for (const [i, call] of calls.entries()) {
    const r = applyAgentToolCall(host, session, call.tool, call.args, now, fields, opts)
    if (r.isError) return { session, mismatch: `call #${i} invoked unknown tool "${call.tool}"` }
    session = r.session
    if (r.result !== call.result) {
      return {
        session,
        mismatch: `probe result diverged at call #${i} (${call.tool}): saved ${JSON.stringify(call.result.slice(0, 120))} vs recomputed ${JSON.stringify(r.result.slice(0, 120))}`,
      }
    }
  }
  return { session, mismatch: null }
}
