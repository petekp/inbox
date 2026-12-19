import { CLAUDE_CODE } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { CODEX } from '../codex/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import { CALL_TIMEOUT_MS } from '../antigravity/src/call-timeout'
import { INBOX_MODEL_MAX_TOKENS } from './inbox-model-cap'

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

/**
 * A host's limits on an inbox model call. An answer past them is dropped, as the host drops it. Claude's tokens are
 * the request's cap: the API stops the reply there, and the mod applies the cut reply.
 */
type Limits = { ms: number; outputTokens: number | null }

export const LIMITS: Record<Agent, Limits> = {
  claude: { ms: 45_000, outputTokens: INBOX_MODEL_MAX_TOKENS },
  codex: { ms: 120_000, outputTokens: null },
  agy: { ms: CALL_TIMEOUT_MS, outputTokens: null },
}
