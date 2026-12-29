import type { Place } from './status'
import type { TurnDialogQuestion } from './items'
import type { HeldSend, LastAction, RowNote, TypedWords } from './press'
import type { Ledger, PrView } from './ledger'
import type { Absence, ActiveTurn, LastHere, TurnEnd, TypedTime } from './presence'

/** Why an API error stopped a turn. `text` holds the error's own word or code when the cause is `other`. */
export type ApiError = { cause: 'rate-limit' | 'overloaded' | 'other'; text: string | null }

/** Why the session halted outside the conversation, from the error Claude Code classified it with. */
export type Stop = {
  kind: 'sign-in' | 'billing' | 'usage-limit' | 'api-error'
  /** Set on an `api-error` stop, and null on the others. */
  apiError: ApiError | null
  /**
   * The host's word for the error, such as `authentication_failed`. Readers use `apiError`. It is still written so a
   * build from before `apiError` draws the stop as it did.
   */
  detail: string
  /** When a usage limit resets, as Claude Code said it: "7:33pm". */
  resets: string | null
  at: number
}

export type Dialog = {
  kind: 'permission' | 'question'
  /** The question, or what a permission title says after "Allow": "Claude to edit README.md". */
  text: string
  /** The command the permission is for, cut to what the row shows, when `text` describes it instead of quoting it. */
  command?: string
  /** The tool call it is for, so it closes when that call ends. */
  key: string
}

/** Whether the person is away from the mod's session, and the minute of the last clock tick while away, so the pane's ages redraw each minute. */
export type Away = {
  lastActiveAt: number
  isAway: boolean
  minute: number
}

/** The mod's presence as builds before the shared session kept it. */
export type OldPresence = Away & {
  isUpdating: boolean
  ledgerState: 'current' | 'behind' | 'failed'
  turnsStarted: number
  turnsApplied: number
}

export type Tab = 'needsYou' | 'findings' | 'prs'

/** A tab that shows a page instead of rows. `'overview'` is the Status tab, under the id it was saved with. */
export type PageTab = 'overview'

/**
 * A tab's open row: its id, its position, and when a click or key opened it.
 * `id: null` with `openedAt: 0` means no row was opened in this conversation, so
 * the pane draws the tab's top row open. `openedAt: 0` with an id means the row
 * was open by that default when pressed, so it is not guarded.
 */
export type Cursor = { id: string | null; index: number; openedAt: number }

/**
 * A row's collapse: when, and the address of the row's newest entry GitHub gave no time, as it was then. A new such
 * entry has another address, so it counts as new.
 */
export type RowCollapse = { at: number; untimedUrl?: string }

export type PrViews = {
  views: Record<string, PrView>
  branchRef: string | null
  isFetching: boolean
  /** The mod sets this when its last fetch found no gh to start. Codex keeps its own flag in the server. */
  isGhMissing?: boolean
  /** Set by the last fetch whose gh runs answered: whether one of them asked for a sign-in. */
  isGhSignedOut?: boolean
  /** Set by each fetch that needed glab, for a GitLab merge request or a repository on GitLab: whether glab could not start. */
  isGlabMissing?: boolean
  /** Set by the last fetch whose glab runs answered: whether glab had no sign-in for a host it read. */
  isGlabSignedOut?: boolean
  /** Why the last fetch read none of the PRs. Null, or absent, once a fetch reads them again. */
  failure?: PrFetchFailure | null
  /** Why each tracked PR that has no view could not be read, by ref, from the last fetch that tried. */
  unread?: Record<string, string>
}

/**
 * A cause that stopped a whole fetch, so every PR keeps its last view: GitHub's hourly limit is used up until
 * `resetsAt`, null when GitHub did not say; GitHub could not be reached; gh did not answer in time; or GitHub answered
 * with an error, whose first line is `text`. `at` is when the fetch failed. `forge` is `gitlab` for the same causes
 * met reading GitLab through glab, and absent for GitHub.
 */
export type PrFetchFailure = (
  | { kind: 'limit'; at: number; resetsAt: number | null }
  | { kind: 'unreachable'; at: number }
  | { kind: 'timed-out'; at: number }
  | { kind: 'error'; at: number; text: string }
) & { forge?: 'gitlab' }

/**
 * The turns started in this session, and how many of them reached the
 * ledger. A load that finds more started than applied catches up.
 */
export type Turns = { turnsStarted: number; turnsApplied: number }

/**
 * The sample state `/inbox demo` shows in place of the session's own. Presses
 * on it change only this copy, so nothing reaches the real inbox, its store or Claude.
 */
export type DemoCopy = {
  ledger: Ledger
  stop: Stop | null
  prViews: PrViews
  lastActions: Record<string, LastAction>
  /** Each sample row's latest note, by the row's id. */
  notes: Record<string, RowNote>
  turns: Turns
  /** The sample rows the person collapsed, as `Session.collapsed`. A copy saved before collapsing existed has none. */
  collapsed?: Record<string, RowCollapse>
}

export type Exchange = {
  /** What the person typed; null when something else started the turn. */
  person: string | null
  trigger: string | null
  activity: string[]
  reply: string
  /** The person-prompt count when the reply was written. */
  turn: number
  press: Press | null
  screen: string
  /** The agent's own task list when the reply was written. */
  tasks: HostTask[]
}

export type Press = { id: string; action: 'answer' | 'explain' | 'compare' | 'run' | 'done' }

/** The inbox text the agent last read beside a prompt, and the closed items it was told about. */
export type Told = { inbox: string | null; closed: string[] }

export type HostTaskStatus = 'pending' | 'in-progress' | 'done' | 'dropped' | 'blocked'

/** One task of the agent's own task list, as its host reports it. */
export type HostTask = { id: string; text: string; status: HostTaskStatus }

/**
 * A Status call that wrote nothing. `cause` is `no-answer` when the call gave no text, or `refused` when it answered
 * twice with text the parser refused, and then `answer` holds the start of the second answer. `catchUpsFailed` counts the catch-ups that failed while it stood, and
 * `catchUpTurn` is `turnsStarted` at the last of them, so the next catch-up waits longer after each (`needsCatchUp`).
 * Saved failures from before these fields read as none.
 */
export type StatusFailure = {
  at: number
  cause: 'no-answer' | 'refused'
  answer: string | null
  catchUpsFailed?: number
  catchUpTurn?: number
}

/**
 * Which call of an update a model call is. The ledger call reads a reply's exchange, with `isRetry` when the
 * exchange's first call failed, or the whole conversation for a catch-up. The update flow keeps no mark of a repeated
 * catch-up, so a catch-up says nothing of retries. The Status call reads a reply's exchange, the running turn or a
 * catch-up's conversation, with `isRetry` when its first answer held no operation.
 */
export type CallKind =
  | { call: 'ledger'; reads: 'reply'; isRetry: boolean }
  | { call: 'ledger'; reads: 'catch-up' }
  | { call: 'status'; reads: 'reply' | 'mid-turn' | 'catch-up'; isRetry: boolean }

/**
 * A model call run as a process that failed: the binary it ran, its exit code, and the end of the diagnostic lines of
 * its stderr, its errors and warnings. One that could not start has code -1 and its error's code as `errorCode` when
 * it has one. One a signal ended has code -1 and the `signal`. One that timed out has code -2 and the `timeoutMs` it
 * had.
 */
export type ProcessFailure = {
  cli: string
  code: number
  stderr: string
  signal: string | null
  errorCode: string | null
  timeoutMs: number | null
}

/**
 * A model call that gave no usable answer. `cause` is `process` when the call's process failed, `error` when the
 * call ended with an error, `no-reply` when it ended with no text, `unparseable` when its text could not be read
 * as an answer, and `sign-in` when the model refused it for want of a sign-in. `call`, `reads` and `isRetry` come from its `CallKind`; `isRetry` is null for a catch-up's ledger
 * call. `error` is the start of the host's reason, `answerChars` the length of an unparseable answer, and `ms` how
 * long the call ran. It keeps no prompt, answer or conversation text. A failure a Codex build saved before this
 * record reads null for what it did not keep.
 */
export type CallFailure = {
  at: number
  call: CallKind['call'] | null
  reads: CallKind['reads'] | null
  isRetry: boolean | null
  cause: 'process' | 'error' | 'no-reply' | 'unparseable' | 'sign-in'
  model: string | null
  error: string | null
  answerChars: number | null
  ms: number | null
  process: ProcessFailure | null
}

/**
 * One of the update's calls, the ledger call or the Status call: its last failure, and when a call of it first gave
 * a usable answer after that, or for a refusal for want of a sign-in, when the person signed in. `recoveredAt` is null
 * while every call since the failure has failed, and before one fails.
 */
export type CallRecord = { lastFailure: CallFailure | null; recoveredAt: number | null }

/**
 * The latest answer one of the update's calls gave, parsed or not: when it arrived, the `turn` it answered as an
 * item's `turn` counts turns, what the call read, whether the answer parsed, the start of its text, and the whole
 * text's length as `chars`. `startedAt` is when the call was sent, null in an answer saved before it was kept. A call
 * that gave no text leaves the answer before it.
 */
export type CallAnswer = {
  at: number
  startedAt: number | null
  turn: number
  reads: CallKind['reads']
  isParsed: boolean
  text: string
  chars: number
}

/** One viewer app's lease on this session: rows it has replies on or has seen closed stay in place until `expiresAt` or its release. */
export type RemoteViewerRecord = {
  generation: number
  sequence: number
  expiresAt: number
  released: boolean
  replies: Record<string, number>
  drafted?: string[]
  shownSince: number | null
  tab: string
  shownRows: Record<string, number>
  listActiveAt: number | null
  listInput?: { since: number; last: number } | null
}

/** The viewer leases a session's viewer store keeps, by viewer id. The saved session never holds them. */
export type ViewerLeases = Record<string, RemoteViewerRecord>

/**
 * A command a remote viewer sent, and the durable receipt of what happened to it, as the session's command log keeps
 * it. `revision` is only in records an earlier build saved in the session. `runner` is the process running the
 * command while it is `attempting`.
 */
export type RemoteCommandRecord = {
  timeWasValid?: boolean
  issuedAt?: number
  pendingDelivery?: boolean
  payload: string
  acceptedAt: number
  revision?: string
  runner?: { id: string; startedAt: number } | null
  state: 'accepted' | 'attempting' | 'applied' | 'stale' | 'failed' | 'uncertain' | 'cancelled' | 'refused' | 'expired'
  error: string | null
  row: string
  deliveryId: string | null
  delivered: boolean
}

/**
 * A press from the Herdr look and its outcome: `stale` when `press()` found its row already changed, `refused` when
 * the host applied nothing, with why. A look from before `refused` ignores it.
 */
export type HerdrPressOutcome =
  { id: string; outcome: 'applied' | 'stale' } | { id: string; outcome: 'refused'; why: string }

/** One conversation's inbox: what every host saves and the shared session functions change. */
export type Session = {
  ledger: Ledger
  /** What the turn running now gathered for the per-reply update. */
  turn: {
    person: string | null
    /** What started the turn when the person's words did not, such as a task notification. */
    trigger: string | null
    activity: string[]
    press: Press | null
    /**
     * Set when the turn ended with no end event, as at a quit or a crash, with the session's `turnsStarted` then.
     * `isRead` says a catch-up that began after the cut-off applied. The turn keeps its words and activity for a run
     * that starts again with no prompt, as omp's `/restart` does, until a new prompt drops them, or a new turn starts
     * once a catch-up read them. An earlier build saved no `at`.
     */
    cutOff?: { turnsStarted: number; isRead: boolean; at?: number }
  }
  /** The inbox text the agent last read beside a prompt, and the closed items it was told about. */
  told: Told
  presence: {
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
    /** The turn that left the work still running at the last turn's end, such as a command. */
    workLeftIn?: number | null
    /** The person's last message or press here. Absent in a session an earlier build saved. */
    lastHere?: LastHere | null
    /** The person's last absence of `AWAY_MS` or longer, once they came back. */
    back?: Absence | null
  }
  /** Where the session runs. Null until the host names it. */
  place: Place | null
  /**
   * Exchanges waiting for the inbox model, oldest first, with the turns started when each ended. `failed` marks
   * one whose first update failed: the next update tries it once more, then drops it.
   */
  pending: { ex: Exchange; turnsStarted: number; failed?: true }[]
  /**
   * Messages a press sent, saved before delivery. A prompt that arrives can match an accepted
   * record by its text; an uncertain one stays to block false matches with later presses.
   */
  sent: {
    text: string
    press: Press | null
    at: number
    row: string | null
    queuedId: string | null
    /** The row press's time in milliseconds; null for older records or messages without a row. */
    pressedAt: number | null
    /** The local press identity; null for older records or messages without a row. */
    deliveryId: string | null
    phase?: 'attempting' | 'accepted' | 'uncertain'
    commandIds?: string[]
    held?: HeldSend[]
    /**
     * The process that sends the message while it is `attempting`, as a host with a command log names itself. Absent
     * in older records and in a host with no command log.
     */
    runner?: { id: string; startedAt: number }
  }[]
  lastActions: Record<string, LastAction>
  /**
   * The last press from the Herdr look this host applied. The session published for the look carries it as
   * `lastPress`, so the look can tell a press whose row had already changed from one no host applied.
   */
  lastHerdrPress?: HerdrPressOutcome
  /** The command records an earlier build saved in the session. A write moves them into the command log and drops this. */
  remoteCommands?: Record<string, RemoteCommandRecord>
  /**
   * At least the `issuedAt` of the newest command a press ran, so an earlier build that loads this session refuses a
   * command file sent again as outside its history.
   */
  remoteCommandFloor?: number
  /**
   * The command whose press made the latest write it stamped, and that write's number in this session. A command reads
   * the saved session back and finds its number or a later one, which proves its write was saved.
   */
  commandWrite?: { id: string; seq: number } | null
  /**
   * What the person typed in this session's fields and has not sent, for the look to show again after a restart. Null
   * when they typed nothing. It stays on this machine: `presentedSession` leaves it out of what looks elsewhere read.
   */
  typed: TypedWords | null
  /** The rows the person's replies in progress held at the latest view or press. Every write keeps their closed records. */
  heldRows: string[]
  /**
   * The rows the person collapsed, each with when, by row id: rows of the Asks, Finds and PRs tabs. A row stays
   * collapsed until something new arrives on it, as
   * `core/view/collapse.ts:collapsedRows` decides.
   */
  collapsed: Record<string, RowCollapse>
  /**
   * When the look began showing the tab it shows, at the latest write that knew. Null while no look shows the inbox.
   * Every write keeps the closed records of the rows closed or pressed since then, which stay drawn in place.
   */
  shownSince: number | null
  /** The PRs tab's data: each PR's latest view and the current branch's PR. `isFetching` is always false here; the host knows what runs. */
  prViews: PrViews
  /** Why the last turn stopped, until the next turn starts. */
  stop: Stop | null
  /** The last Status call that wrote nothing, until a later one writes. Saved under the tab's earlier name. */
  overviewFailure: StatusFailure | null
  /** The inbox model's calls with no usable answer, one record for the ledger call and one for the Status call. */
  callFailures: Record<CallKind['call'], CallRecord>
  /** The inbox model's latest answer to the ledger call and to the Status call, null before the first. */
  lastAnswers: Record<CallKind['call'], CallAnswer | null>
  /** When a Status call last wrote, or failed, or started while a turn ran. Null before the first. Saved under the tab's earlier name. */
  lastOverviewCallAt: number | null
  /**
   * The `turnsApplied` that the Status call which last wrote, or failed, was made for. A call made for fewer turns is
   * older, and writes nothing. Saved under the tab's earlier name.
   */
  overviewTurn: number
  /** The agent's own task list, when its host reports one. Empty when the agent keeps none. */
  hostTasks: HostTask[]
  /**
   * The dialog questions an item may still copy: those of the current turn, and of a turn whose exchange waits for the
   * per-reply update.
   */
  dialogQuestions: TurnDialogQuestion[]
  /**
   * The input fields of each inbox tool the agent has in this conversation, which a tool's answer may ask it to send.
   * Only the mod saves them, since Claude Code keeps a conversation's first tools when the conversation resumes on a
   * later build. Null when the session does not know them, as in a session saved before they were kept.
   */
  toolFields: ToolFields | null
}

/** The input fields of each inbox tool, by the tool's name. */
export type ToolFields = { record: string[]; close: string[]; order_prs: string[]; set_milestones?: string[] }
