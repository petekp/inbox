import { applyCatchUp, applyExchangeUpdate } from '../core/domain/ledger-update'
import { conversationRead } from '../core/domain/conversation'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { systemText } from '../core/domain/ledger-prompt'
import { CLAUDE_CODE, guidanceText, guidedCloseDescription } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { parseReply } from '../core/domain/reply-parse'
import { screenText } from '../core/domain/inbox-text'
import { statusSystem } from '../core/domain/status-prompt'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import { statusCallPrompt } from '../core/runtime/status-records'
import { CODEX } from '../codex/src/texts'
import { MODEL as CODEX_INBOX_MODEL } from '../codex/src/update'
import { OMP } from '../omp/src/texts'
import {
  INBOX_MODEL as AGY_INBOX_MODEL,
  INBOX_THOUGHT_LEVEL as AGY_THOUGHT_LEVEL,
} from '../antigravity/src/inbox-model'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import type { Exchange, Ledger } from '../types'
import type { Agent as AgentName, Case as AgentCase } from './agent-checks'
import { guidance, message } from './agent-cli'
import { withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { readsFor } from './agent-reads'
import type { AgyHookTexts } from './agy-hook'
import { agyGuidance, agyHookTexts } from './agy-plugin'
import { CLAUDE_MODEL, INBOX_MODEL_SETTINGS } from './claude-model'
import { HOSTS, limitMs, type Agent as ModelAgent } from './model-agents'
import { inputs, type Case as ModelCase } from './model-case'
import { servedTools, type CaseTools } from './probe-tools'
import { minutes, runReplay, startSession } from './status-replay'
import type { Replay, ReplayDeps, StepResult } from './status-replay'
import { withEvent } from './status-replay-events'

/** Version of the credential-free control-arm product slice interface. */
export const CONTROL_SLICE_VERSION = 1

const AGENT_HOSTS: Record<AgentName, Host> = {
  claude: CLAUDE_CODE,
  codex: CODEX,
  omp: OMP,
  agy: ANTIGRAVITY,
}

export type SliceCallSettings = {
  claudeInboxModel: string
  claudeInboxEffort: string
  claudeInboxMaxTokens: number
  claudeInboxEnv: Record<string, string>
  codexInboxModel: string
  agyInboxModel: string
  agyInboxThoughtLevel: string
  limits: {
    claudeReplyMs: number
    claudeCatchUpMs: number
    codexMs: number
    agyMs: number
  }
}

export type ControlSlice = {
  version: typeof CONTROL_SLICE_VERSION
  callSettings: SliceCallSettings
  modelSystem: (agent: ModelAgent) => string
  modelInputs: (agent: ModelAgent, c: ModelCase) => ReturnType<typeof inputs>
  modelApply: (
    ledger: Ledger,
    answer: string,
    c: ModelCase,
    ex: Exchange,
    now: number,
  ) => { parsed: ReturnType<typeof parseReply>; applied: Ledger | null }
  agentGuidance: (agent: AgentName) => string
  agentCodexGuidance: () => string
  agentClaudeGuidedClose: () => string
  agentAgyGuidance: () => string
  agentMessage: (c: AgentCase, agent: AgentName) => string
  agentAgyHookTexts: (c: AgentCase, isGuided: boolean) => AgyHookTexts
  agentWithPrompt: (c: CaseFile) => AgentCase
  agentServedTools: (agent: AgentName, tools: CaseTools | null | undefined, isClaudeGuided: boolean) => unknown
  agentReadsFor: (agent: AgentName, c: AgentCase, isGuided: boolean) => string[]
  statusSystem: (agent: ModelAgent, without?: readonly GoalPartId[]) => string
  statusProbeTexts: (agent: ModelAgent, replay: Replay, without?: readonly GoalPartId[]) => string[]
  statusRunReplay: (
    replay: Replay,
    deps: Omit<ReplayDeps, 'system'> & { without?: readonly GoalPartId[] },
  ) => Promise<StepResult[]>
}

function initialStatusPrompts(agent: ModelAgent, replay: Replay, without: readonly GoalPartId[]): string[] {
  const host = HOSTS[agent]
  let session = startSession(replay)
  const out: string[] = [statusSystem(without, host)]
  if (replay.hasLedgerCalls) out.push(systemText(host))
  for (const step of replay.steps) {
    const now = step.time ?? minutes(step.at)
    session = (step.events ?? []).reduce((x, e) => withEvent(x, e, now), session)
    const call = step.call
    if (!call) continue
    const input = {
      last: session.ledger.overview,
      asks: session.ledger.items,
      findings: session.ledger.findings,
      tasks: call.kind === 'catch-up' ? [] : (call.tasks ?? []),
      now,
    }
    if (call.kind === 'reply') {
      const ex: Exchange = {
        person: call.person,
        trigger: null,
        activity: call.activity,
        reply: call.reply,
        turn: session.ledger.turn + (call.person === null ? 0 : 1),
        press: null,
        screen: screenText(host, false, null),
        tasks: call.tasks ?? [],
      }
      out.push(statusCallPrompt(input, { kind: 'reply', exchange: ex }))
    } else if (call.kind === 'mid-turn') {
      out.push(
        statusCallPrompt(input, {
          kind: 'mid-turn',
          turn: { person: call.person, trigger: null, activity: call.activity },
        }),
      )
    } else if (call.kind === 'catch-up') {
      out.push(statusCallPrompt(input, { kind: 'catch-up', conversation: call.conversation }))
    } else if (call.kind === 'recorded') {
      out.push(statusCallPrompt(input, call.read))
    }
  }
  return out
}

/**
 * Pure, credential-free export of this ref's product-text and product-behavior slice across all three suites.
 * Loaded from `git archive <ref>` via HEAD's `esbuild` so the control arm runs its own prompts, tool schemas,
 * parsers, and Status runtime while HEAD supplies the harness, sandbox, pinned CLIs, and graders.
 */
export function exportControlSlice(): ControlSlice {
  return {
    version: CONTROL_SLICE_VERSION,
    callSettings: {
      claudeInboxModel: CLAUDE_MODEL,
      claudeInboxEffort: INBOX_MODEL_SETTINGS.effort,
      claudeInboxMaxTokens: INBOX_MODEL_SETTINGS.maxTokens,
      claudeInboxEnv: { ...INBOX_MODEL_SETTINGS.env },
      codexInboxModel: CODEX_INBOX_MODEL,
      agyInboxModel: AGY_INBOX_MODEL,
      agyInboxThoughtLevel: AGY_THOUGHT_LEVEL,
      limits: {
        claudeReplyMs: limitMs('claude', 'reply'),
        claudeCatchUpMs: limitMs('claude', 'catch-up'),
        codexMs: limitMs('codex', 'reply'),
        agyMs: limitMs('agy', 'reply'),
      },
    },
    modelSystem: agent => systemText(HOSTS[agent]),
    modelInputs: (agent, c) => inputs(agent, c),
    modelApply: (ledger, answer, c, ex, now) => {
      const parsed = parseReply(answer, c.catchUp ?? ex)
      if (parsed === null) return { parsed: null, applied: null }
      const base = upgradeLedger({ ...EMPTY, ...ledger } as Ledger)
      const applied =
        c.catchUp === undefined
          ? applyExchangeUpdate(base, parsed, ex, now, now)
          : applyCatchUp(base, parsed, conversationRead(c.catchUp), now, now)
      return { parsed, applied }
    },
    agentGuidance: agent => guidanceText(AGENT_HOSTS[agent]),
    agentCodexGuidance: () => guidance(CODEX),
    agentClaudeGuidedClose: () => guidedCloseDescription(CLAUDE_CODE, ''),
    agentAgyGuidance: () => agyGuidance(),
    agentMessage: (c, agent) => message(c, AGENT_HOSTS[agent]),
    agentAgyHookTexts: (c, isGuided) => agyHookTexts(c, isGuided),
    agentWithPrompt: c => withPrompt(c),
    agentServedTools: (agent, tools, isClaudeGuided) => servedTools(AGENT_HOSTS[agent], tools, isClaudeGuided),
    agentReadsFor: (agent, c, isGuided) => readsFor(agent, c, isGuided),
    statusSystem: (agent, without = []) => statusSystem(without, HOSTS[agent]),
    statusProbeTexts: (agent, replay, without = []) => initialStatusPrompts(agent, replay, without),
    statusRunReplay: (replay, { without = [], ...deps }) =>
      runReplay(replay, { ...deps, system: statusSystem(without, HOSTS[deps.agent]) }),
  }
}
