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
import type { ToolCall, TurnEvent } from './hook-events'
import { STOP_GRACE_MS, turnEndSign } from './terminal-status'
import type { TerminalStatus } from './terminal-status'
import type { AgyState } from './state'
import { ANTIGRAVITY, INBOX_SERVER } from './texts'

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
  return { ...cutOffTurn(s, now), stopAwaited: null }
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
      return plain({ ...turnStarted(s, now), stopAwaited: null })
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
      return plain({ ...endTurn(ANTIGRAVITY, turnEnded(s, now, now), reply, isOpen), stopAwaited: null })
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
      return withStopOverdue({ ...s, stopAwaited: s.stopAwaited ?? { since: status.changedAt ?? now, error: null } }, now)
    case 'running':
      return { ...s, stopAwaited: null }
    case 'none':
      return withStopOverdue(s, now)
  }
}

/** Ends a turn the terminal showed over `STOP_GRACE_MS` ago whose Stop never came. The host calls it on a timer. */
export function withStopOverdue(s: AgyState, now: number): AgyState {
  const isOverdue = s.stopAwaited !== null && now - s.stopAwaited.since >= STOP_GRACE_MS

  return isOverdue ? cutOff(s, now) : s
}
