import { CLAUDE_CODE } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { CODEX } from '../codex/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import { CALL_TIMEOUT_MS } from '../antigravity/src/call-timeout'
import type { CallKind } from '../types'

/** An agent whose inbox model the ledger and Status suites call: Sonnet through `claude -p` with settings close to the mod's, Codex, or agy. */
export type Agent = 'claude' | 'codex' | 'agy'

/** Each agent's host, whose texts its inbox model reads. */
export const HOSTS: Record<Agent, Host> = { claude: CLAUDE_CODE, codex: CODEX, agy: ANTIGRAVITY }

const SELECTIONS: Record<string, Agent[]> = {
  both: ['claude', 'codex'],
  all: ['claude', 'codex', 'agy'],
  claude: ['claude'],
  codex: ['codex'],
  agy: ['agy'],
}

/** The agents an `--agent` value names. Throws for an unknown value. */
export function selectAgents(value: string): Agent[] {
  const agents = SELECTIONS[value]
  if (!agents) throw new Error(`Unknown --agent ${value}. Use claude, codex, agy, both or all.`)

  return agents
}

type AgySettings = { model: string | null; thoughtLevel?: string | null }

/**
 * Why the agy route cannot run, or null when it can. `settings` are what the session the route opened with no prompt
 * runs on, or null when it failed, for the reason `why`. A session on a model or thinking level other than `asked`'s
 * would record its answers as `asked`'s.
 */
export function agyRouteFailure(
  settings: AgySettings | null,
  asked: { model: string; thoughtLevel: string },
  why: string,
): string | null {
  if (settings === null) return `agy could not open an inbox model session: ${why}`
  const isOtherModel = settings.model !== null && settings.model !== asked.model
  if (isOtherModel) return `agy runs the inbox model's session on ${settings.model}, not ${asked.model}`
  const level = settings.thoughtLevel ?? null
  const isOtherLevel = level !== null && level !== asked.thoughtLevel
  if (isOtherLevel) return `agy runs the inbox model's session at thought_level ${level}, not ${asked.thoughtLevel}`

  return null
}

/** A host's time limit on an inbox model call. An answer that comes back after it is dropped, as the host drops it. */
export const LIMITS: Record<Agent, { ms: number }> = {
  claude: { ms: 45_000 },
  codex: { ms: 120_000 },
  agy: { ms: CALL_TIMEOUT_MS },
}

/** A host's time limit keyed by call kind (Claude allows 90s for catch-up calls in `hooks/mod/mod-updates.ts`). */
export function limitMs(agent: Agent, reads: CallKind['reads']): number {
  if (agent === 'claude' && reads === 'catch-up') return 90_000

  return LIMITS[agent].ms
}

/**
 * Whether a ledger call exceeded the host's time limit: a delivered answer strictly past `limit`, or a null answer
 * only when the host runner explicitly reports that the call was stopped at its time limit (`isTimedOut`).
 */
export const isOverLimitAnswer = (answer: string | null, ms: number, limit: number, isTimedOut = false): boolean =>
  answer === null ? isTimedOut : ms > limit

/**
 * Classifies one ledger call outcome. Auth/quota/overload outages on a null answer always win, a null answer counts as
 * `overLimit` only when the host runner explicitly stopped the call at its time limit (`isTimedOut`), and any other
 * null answer (such as a slow connection error) stays an ungraded `error` (exit 2).
 */
export function classifyLedgerOutcome(
  answer: string | null,
  ms: number,
  limit: number,
  isOutage: boolean,
  isTimedOut = false,
): 'outage' | 'overLimit' | 'error' | 'delivered' {
  if (answer === null && isOutage) return 'outage'
  if (isOverLimitAnswer(answer, ms, limit, isTimedOut)) return 'overLimit'
  if (answer === null) return 'error'

  return 'delivered'
}
