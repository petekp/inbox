import {
  startContext,
  cleared,
  cutOffTurn,
  endTurn,
  messageTyped,
  notePrompt,
  noteActivity,
  noteCommandOutput,
  turnEnded,
  turnStarted,
} from '../../core/runtime/session-turns'
import type { SentBy } from '../../core/runtime/session-turns'
import { checkVersion, SESSION_VERSION } from '../../core/domain/session-version'
import { emptySession, upgradeSession } from '../../core/view/session-files'
import type { SavedSession } from '../../core/view/session-files'
import type { Session } from '../../types'
import { sessionFileStore } from '../../node-host/session-state'
import type { HeldMessage } from './deliver'
import type { ModelConversation } from './inbox-model'
import type { ToolCall, TurnEvent } from './hook-events'
import { STOP_GRACE_MS, turnEndSign } from './terminal-status'
import type { TerminalStatus } from './terminal-status'
import { ANTIGRAVITY, INBOX_SERVER } from './texts'

/** One root conversation's state. A subagent's conversation shares its root's. */
export type AgyState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** Press messages waiting for the running turn to end or the open dialog to close, oldest first. */
  held: HeldMessage[]
  /** When the terminal showed the running turn done or failed, while its Stop hook has not come. */
  stopAwaitedSince: number | null
  /** The inbox model's conversations saved in the person's agy history and not yet deleted. */
  modelConversations: ModelConversation[]
}

export function emptyAgyState(sessionId: string): AgyState {
  return {
    version: SESSION_VERSION,
    sessionId,
    ...emptySession(),
    held: [],
    stopAwaitedSince: null,
    modelConversations: [],
  }
}

type Saved = SavedSession &
  Partial<Pick<AgyState, 'version' | 'sessionId' | 'held' | 'stopAwaitedSince' | 'modelConversations'>>

function upgraded(saved: Saved, sessionId: string): AgyState {
  checkVersion(saved)

  return {
    version: SESSION_VERSION,
    sessionId,
    ...upgradeSession(saved),
    held: saved.held ?? [],
    stopAwaitedSince: saved.stopAwaitedSince ?? null,
    modelConversations: saved.modelConversations ?? [],
  }
}

/** The saved states, one file per root conversation id. */
export const agyStore = sessionFileStore<AgyState, Saved>({ empty: emptyAgyState, upgrade: upgraded })

const text = (args: Record<string, unknown>, key: string) =>
  typeof args[key] === 'string' ? (args[key] as string) : ''

/** The turn activity line for one of agy's tools, or null for a tool the inbox does not report. */
function agyToolActivity(call: ToolCall): string | null {
  switch (call.name) {
    case 'run_command':
      return `ran: ${text(call.args, 'CommandLine').slice(0, 140)}`
    case 'invoke_subagent':
      return `started agent: ${text(call.args, 'Role')}`
    case 'call_mcp_tool': {
      const server = text(call.args, 'ServerName')
      return server === INBOX_SERVER ? null : `called ${server}/${text(call.args, 'ToolName')}`
    }
  }

  return null
}

/** Ends a turn whose Stop never came, as the other hosts end one: its words and activity wait for a catch-up. */
function cutOff(s: AgyState, now: number): AgyState {
  return { ...cutOffTurn(s, now), stopAwaitedSince: null }
}

type Applied = { state: AgyState; notes: string[]; sentBy: SentBy | null }

/**
 * Applies one turn event to the state of the session it names. `reply` is the turn's reply, which a `turn-end` needs
 * and agy's Stop does not carry: the host reads it from the transcript. `notes` is what the hook puts before the model.
 */
export function applyTurnEvent(
  s: AgyState,
  e: TurnEvent,
  { now, isOpen, reply }: { now: number; isOpen: boolean; reply: string },
): Applied {
  const plain = (state: AgyState): Applied => ({ state, notes: [], sentBy: null })
  switch (e.kind) {
    case 'started':
      return { state: s, notes: [startContext(ANTIGRAVITY, s, undefined)].filter(n => n !== null), sentBy: null }
    case 'resumed': {
      const behind = { ...s, presence: { ...s.presence, ledgerState: 'behind' as const } }
      return { state: behind, notes: [startContext(ANTIGRAVITY, s, undefined)].filter(n => n !== null), sentBy: null }
    }
    case 'cleared':
      return plain({ ...cleared(s), held: [] })
    case 'prompt': {
      const r = notePrompt(ANTIGRAVITY, s, e.text, isOpen)
      return { ...r, state: r.sentBy === null ? messageTyped(r.state, now) : r.state }
    }
    case 'turn-start':
      return plain({ ...turnStarted(s, now), stopAwaitedSince: null })
    case 'turn-cut-off':
      return plain(cutOff(s, now))
    case 'tool': {
      const noted = noteActivity(s, agyToolActivity(e.toolCall))
      const isCommand = e.toolCall.name === 'run_command'
      return plain(isCommand ? noteCommandOutput(noted, text(e.toolCall.args, 'CommandLine'), e.result) : noted)
    }
    case 'turn-end': {
      const hasEndedOnTerminal = !s.presence.isTurnRunning
      if (hasEndedOnTerminal) return plain(s)
      return plain({ ...endTurn(ANTIGRAVITY, turnEnded(s, now, now), reply, isOpen), stopAwaitedSince: null })
    }
    case 'task-list':
      return plain({
        ...s,
        hostTasks: e.steps.map((step, i) => ({ id: String(i + 1), text: step.title, status: step.status })),
      })
    case 'turn-paused':
    case 'child-activity':
      return plain(s)
  }
}

/**
 * Applies a terminal status to the running turn. `foregroundPid` is the terminal's foreground program as `hc get` read it
 * at this status change. A turn the terminal shows done or failed ends at its Stop, or through `withStopOverdue` once
 * `STOP_GRACE_MS` has passed with none.
 */
export function withTerminalStatus(
  s: AgyState,
  status: TerminalStatus,
  { now, agyPid, foregroundPid }: { now: number; agyPid: number; foregroundPid: number | null },
): AgyState {
  switch (turnEndSign(s.presence, status, { agyPid, foregroundPid })) {
    case 'end-now':
      return cutOff(s, now)
    case 'await-stop':
      return withStopOverdue({ ...s, stopAwaitedSince: s.stopAwaitedSince ?? status.changedAt }, now)
    case 'running':
      return { ...s, stopAwaitedSince: null }
    case 'none':
      return withStopOverdue(s, now)
  }
}

/** Ends a turn the terminal showed over `STOP_GRACE_MS` ago whose Stop never came. The host calls it on a timer. */
export function withStopOverdue(s: AgyState, now: number): AgyState {
  const isOverdue = s.stopAwaitedSince !== null && now - s.stopAwaitedSince >= STOP_GRACE_MS

  return isOverdue ? cutOff(s, now) : s
}
