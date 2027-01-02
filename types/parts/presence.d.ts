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

/**
 * `turn` is the session's `turnsStarted` during the turn, and `at` its `lastReplyAt`. `isStillRead` marks a cancelled turn
 * that the inbox model reads all the same, as one does that ended on a dismissed dialog.
 */
export type TurnEnd = { turn: number; at: number; how: 'finished' | 'failed' | 'cancelled'; isStillRead?: true }

/** When the person was last here. A session an earlier build saved also holds where the goal's steps stood then. */
export type LastHere = { at: number }

/**
 * A sentence for the person who comes back: what they can use now, what comes next for them, or what went wrong.
 * `cites` are the ids of the saved work it tells of.
 */
export type AwaySentence = { kind: 'use-now' | 'next' | 'went-wrong'; text: string; cites: string[] }

/** The start of a reply that finished or changed work, and when the Status read it. */
export type AwayPiece = { at: number; text: string }

/**
 * The newest model call that wrote sentences. `turn` is the session's `turnsStarted` as it was sent. `isOnReturn` says
 * the person was back by then. `endedAt` is when it answered or failed.
 */
export type AwayCall = {
  askedAt: number
  turn: number
  isOnReturn: boolean
  outcome: 'running' | 'answered' | 'failed'
  endedAt?: number
}

/**
 * What one call wrote. `coversTo` is when it read the saved work. `isPartial` says that a sentence of the
 * answer was dropped, because the saved work did not bear it out or the answer had too many. Absent when none was.
 *
 * `read` is the work the call read, for a host where another window of the session can take the answer over. In the
 * answer that window holds, `missesFrom` is when the first work of its own copy changed that no sentence or call covers.
 */
export type AwayAnswer = {
  sentences: AwaySentence[]
  coversTo: number
  isPartial?: true
  read?: AwayWorkRead[]
  missesFrom?: number
}

/**
 * Work a call read, by its name key. `id` is its id in the session copy that holds the answer, absent when that copy has
 * no such work. `facts` is its status, where it stands and what it still needs. An earlier build wrote neither, and a
 * window that still runs one reads `state`, where `still-to-come` is finished work the person does not have yet.
 */
export type AwayWorkRead = {
  id?: string
  name: string
  facts?: string
  state: 'open' | 'still-to-come' | 'in-use' | 'dropped'
}

/** What tells the person what changed since `since`, when they were last here. */
export type AwayNote = {
  since: number
  /** Kept from the moment they leave, oldest first, for the call to read. */
  pieces: AwayPiece[]
  /** What the note says. Null before a call answered. */
  answer: AwayAnswer | null
  /**
   * What a call wrote while a person who came back had the Status open. It becomes `answer` when a look ends or the next
   * one starts, so nothing moves under them as it arrives.
   */
  held: AwayAnswer | null
  call: AwayCall | null
  /** How far into the absence the person has read, from a look at the Status before they came back. Absent without one. */
  seenTo?: number
}

/** A message the person sent or a press they made, and when they were last here before it. */
export type Move = LastHere & { hereBefore: number }

/**
 * When the person left, and in `read` when they had read what changed. `read` is null until then.
 * `endedAt` is when they came back, absent while they are away and in a session an earlier build saved.
 * `moves` are their messages and presses outside the note, oldest first, from the one that brought them back up to the
 * one that ended the note. Absent in a session an earlier build saved.
 */
export type Absence = LastHere & {
  read: LastHere | null
  endedAt?: number
  moves?: Move[]
  note?: AwayNote
}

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
  /** The turn that left the work still running at the last turn's end, such as a test run. A development server is none. */
  workLeftIn?: number | null
  /** The person's last message or press here. Absent in a session an earlier build saved. */
  lastHere?: LastHere | null
  /** The person's last absence of `AWAY_MS` or longer, once they came back. */
  back?: Absence | null
  /** What will tell the person what changed since `lastHere`, once they have been away for `AWAY_MS`. */
  awayNote?: AwayNote | null
  /**
   * When the prompt that launched a delegate session arrived. Another agent wrote it, so it does not count as a message
   * the person typed. Absent in any other session.
   */
  launchedAt?: number | null
}
