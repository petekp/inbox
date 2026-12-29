export {}

/** `turn` is the session's `turnsStarted` during the turn. `at` is when the host last saw it active, saved at most once a minute. */
export type ActiveTurn = {
  turn: number
  /**
   * The process that runs the turn, or null when the host does not know it. `machine` names the machine or container
   * whose process ids `pid` is one of. An earlier build saved none.
   */
  runner: { pid: number; startedAt: number | null; machine?: string } | null
  /** The host's own id for the turn, as Codex gives one. */
  id?: string
  at: number
  /** The host found that the turn's process ended and the turn did not. */
  isLost?: true
}

/**
 * When the person sent a message they typed: at `at`, after every press they made from `since` on. A host that hears a
 * message only as the agent reads it does not know when the person typed one that waited for a turn's end, so there
 * `since` is when the last turn ended.
 */
export type TypedTime = { at: number; since: number }

/** `turn` is the session's `turnsStarted` during the turn, and `at` its `lastReplyAt`. */
export type TurnEnd = { turn: number; at: number; how: 'finished' | 'failed' | 'cancelled' }

/**
 * Where the goal's steps stood at a time, by milestone id. `goalSetAt` says which goal. `steps` is null with no goal,
 * while the goal waits for its steps, and when an earlier build saved the time.
 */
export type LastHere = {
  at: number
  goalSetAt: number | null
  steps: Record<string, 'open' | 'done' | 'dropped'> | null
}

/** Where the steps stood as the person left, and in `read` as they had read what changed. `read` is null until then. */
export type Absence = LastHere & { read: LastHere | null }

/** When the person and the agent were last active in a session, and how far its turns got. */
export type Presence = {
  /** Prompts that started a turn, and how many of those turns the inbox model has summarized. */
  turnsStarted: number
  turnsApplied: number
  /** `behind`: the ledger may have missed a turn, and a host that can catch up does. Only `failed` shows. */
  ledgerState: 'current' | 'behind' | 'failed'
  /**
   * An exchange failed twice and was dropped, so its reply never reached the ledger. A later update that applies
   * keeps `failed` until a catch-up covers it.
   */
  hasDroppedReply: boolean
  /** Update attempts in a row whose model answer failed since the ledger was last current, retries included. */
  failedAttempts: number
  /** The last catch-up could not read the conversation. The next update tries again, and a catch-up that reads it clears this. */
  isConversationUnreadable: boolean
  isUpdating: boolean
  /** Whether the main agent's turn runs. A subagent's turn does not set it. */
  isTurnRunning: boolean
  /** When the running turn started; null when the host did not say. */
  turnStartedAt: number | null
  /** When the agent's last turn ended. */
  lastReplyAt: number | null
  /**
   * When the person last sent a message they typed. A message a press sent does not count. A row that settled before
   * it folds, once its Undo ends.
   */
  lastTypedMessageAt: number | null
  /** The last typed message whose order among the presses is known. A slash command does not count. */
  typedTime?: TypedTime | null
  /**
   * The turn the host last saw run. It stays after a turn that ended with no end event, so the next load can tell
   * that the turn was lost. Null once a turn ends. Absent in a session an earlier build saved.
   */
  activeTurn?: ActiveTurn | null
  /** How the last turn ended. Absent in a session an earlier build saved. */
  lastTurnEnd?: TurnEnd | null
  /** The person's last message or press here. Absent in a session an earlier build saved. */
  lastHere?: LastHere | null
  /** The person's last absence of `AWAY_MS` or longer, once they came back. */
  back?: Absence | null
  /**
   * When the prompt that launched a delegate session arrived. Another agent wrote it, so it does not count as a message
   * the person typed. Absent in any other session.
   */
  launchedAt?: number | null
}
