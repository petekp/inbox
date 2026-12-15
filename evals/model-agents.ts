import { CLAUDE_CODE } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { CODEX } from '../codex/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import { CALL_TIMEOUT_MS } from '../antigravity/src/call-timeout'

/** An agent whose inbox model the ledger and Status suites call: Sonnet as the mod calls it, Codex, or agy. */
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

/** A host's limits on an inbox model call. An answer past them is dropped, as the host drops it. */
type Limits = { ms: number; outputTokens: number | null }

export const LIMITS: Record<Agent, Limits> = {
  claude: { ms: 45_000, outputTokens: 1600 },
  codex: { ms: 120_000, outputTokens: null },
  agy: { ms: CALL_TIMEOUT_MS, outputTokens: null },
}
