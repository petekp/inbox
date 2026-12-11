import {
  startContext,
  cleared,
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
import type { ToolCall, TurnEvent } from './hook-events'
import { isTurnOverOnTerminal } from './terminal-status'
import type { TerminalStatus } from './terminal-status'
import { ANTIGRAVITY, INBOX_SERVER } from './texts'

/** One root conversation's state. A subagent's conversation shares its root's. */
export type AgyState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** Press messages waiting for the running turn to end or the open dialog to close, oldest first. */
  held: HeldMessage[]
}

export function emptyAgyState(sessionId: string): AgyState {
  return { version: SESSION_VERSION, sessionId, ...emptySession(), held: [] }
}

type Saved = SavedSession & Partial<Pick<AgyState, 'version' | 'sessionId' | 'held'>>

function upgraded(saved: Saved, sessionId: string): AgyState {
  checkVersion(saved)

  return { version: SESSION_VERSION, sessionId, ...upgradeSession(saved), held: saved.held ?? [] }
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

/** A turn that ended with no Stop, after Esc or a denied permission: nothing to reply, so no exchange queues. */
function endedWithoutStop(s: AgyState, now: number, isOpen: boolean): AgyState {
  return s.presence.isTurnRunning ? endTurn(ANTIGRAVITY, turnEnded(s, null, now), '', isOpen) : s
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
      return plain(turnStarted(s, now))
    case 'turn-cut-off':
      return plain(endedWithoutStop(s, now, isOpen))
    case 'tool': {
      const noted = noteActivity(s, agyToolActivity(e.toolCall))
      const isCommand = e.toolCall.name === 'run_command'
      return plain(isCommand ? noteCommandOutput(noted, text(e.toolCall.args, 'CommandLine'), e.result) : noted)
    }
    case 'turn-end':
      return plain(endTurn(ANTIGRAVITY, turnEnded(s, now, now), reply, isOpen))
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

/** Ends a turn the terminal shows over though no Stop came, as after Esc or a denied permission. */
export function withTerminalStatus(s: AgyState, status: TerminalStatus, now: number, isOpen: boolean): AgyState {
  return isTurnOverOnTerminal(s.presence, status) ? endedWithoutStop(s, now, isOpen) : s
}
