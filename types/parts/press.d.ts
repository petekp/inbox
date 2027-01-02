/**
 * What a press does, which decides what its row shows at once. Talk asks Claude
 * to talk or draft; Hand-off gives Claude the row's work, so the row folds;
 * Local opens or copies on the person's machine; Mark changes state and sends
 * nothing while it can be undone, or closes a question with its answer; View changes only the screen.
 */
export type PressKind = 'talk' | 'handoff' | 'local' | 'mark' | 'view'

export type LastAction = {
  commandId?: string
  kind: Exclude<PressKind, 'view'>
  /** The action's id, as `actionId` makes it, so that action reads "… again". */
  action: string
  /** The label of the action pressed, as in "Discuss". */
  text: string
  /** The words the person typed, on a reply. Missing on a reply saved before the inbox kept them, which reads without them. */
  reply?: string
  /** The number its question's title showed when a reply handed it off. The row keeps it while it waits for the reply's turn. */
  number?: number
  /** The answers a reply to a question's points carried, by point name. Its `reply` then says how many points are answered. */
  points?: Record<string, PointAnswer>
  /** A later press can replace a reply before the agent takes it. Keep the receipt without retaining the text. */
  priorReply?: { id: string; arrived: boolean }
  /** The earlier sends of answers to the question's points that `sendsToKeep` picks, oldest first. */
  earlierSends?: PointSend[]
  /** The points whose lost comments this reply carries, typed once the question had no points. It takes their place unless it is lost too. */
  replaces?: string[]
  at: number
  /** What its question, task or finding asked at the press, as `askedOf` hashes it. Missing on other rows, and on a press saved before the inbox kept it. */
  asked?: string
  /**
   * When the age its row showed before this press counted from, when an earlier press set that age. A row this press
   * settles keeps that age's room. Missing when no earlier press did, and on a press saved before the inbox kept it.
   */
  priorAgeAt?: number
  /** Order of presses in the Claude host while their saves may overlap. */
  pressOrder?: number
  /** The turns started when it was pressed, so a handed-off row folds until the update for a later turn applies. */
  turnsStarted?: number
  /** When the turn that followed a hand-off press, or a press that asked for a stopped server, ended, answered or not. A PR's hand-off button reads "… again" only once a fetch has read the PR after it. */
  repliedAt?: number
  /** That turn was cancelled or failed, where the host can tell, so the agent may not have done what was asked. */
  isTurnCutOff?: true
  /** When the person last asked again for a review of this row's PR, kept on a later press of the row. */
  reviewAskedAt?: number
  /** The latest Local press's outcome: its opens and copies, pending until each has run. A later press moves it to `earlierPresses`. */
  result?: LocalResult
  /**
   * The row's earlier presses, oldest first: the latest one of each other action, as `pressesToKeep` picks them. Each
   * keeps its own delivery, turn or result, so its button stays out until its own work ends. Missing when there are none,
   * and on a press saved before the inbox kept them.
   */
  earlierPresses?: LastAction[]
  /**
   * What a press on a whole pull request handed the agent, as `core/domain/pr-ask.ts` names each need. Missing on any other
   * press, and on one saved before the inbox kept it.
   */
  needs?: string[]
  /** The press of the whole pull request sent this comment or check with the rest. Missing when it was pressed by itself. */
  isWithPr?: true
  /** Whether the press's message reached the agent. Missing on a press that sent nothing, and on one saved before the mod kept it, which reads as arrived. */
  delivery?: Delivery
  /** A reply to a choice the agent made alone: the person looked at the Status after it went out, so the choice can leave the page. */
  isResultSeen?: true
  /** When `isResultSeen` was set. Absent in a session an earlier build saved. */
  resultSeenAt?: number
  /** Undo on a finding Fix handed off, which lists the row again while the agent works on it. */
  isKept?: true
  /** It repeated the latest action, so its button keeps reading "… again" while the press is out. */
  isRepeat?: true
  /**
   * A PR's Dismiss on a PR only the agent's order showed, so its Undo does not link it while the order still ranks it.
   * Missing on a Dismiss of a linked PR.
   */
  isUnlinked?: true
  /**
   * The merges of the agent's order, when they were not sent: when the person dismissed the row that said so. No row says
   * it again, unless Undo of that Dismiss brings it back.
   */
  dismissedAt?: number
  /**
   * A PR's Dismiss: the PR's title, which the Status names a merged or closed PR with. Missing on a Dismiss saved before
   * the inbox kept it.
   */
  prTitle?: string
  /** A PR's Dismiss: the ledger turns of the latest messages since it that name the PR. Missing when none did. */
  namedTurns?: number[]
  /**
   * The row's latest explanation, in Claude Code. `replyId` is the transcript row where its reply's text begins, which
   * Show explanation scrolls to, and a later press on the row keeps it. `isAwaitingReply` marks an Explain press whose
   * message started a turn of its own and whose reply has not begun; a message that entered a running turn marks none.
   * `isFirstReply` marks the row's first explanation, whose button waits for that Explain press to settle. Missing on
   * rows never explained, and on presses saved before the mod kept it.
   */
  explanation?: { replyId?: string; isAwaitingReply?: true; isFirstReply?: true }
}

/** The answers that the press at `at` sent to a question's points, and how its message went. */
export type PointSend = { at: number; points: Record<string, PointAnswer>; delivery: Delivery }

/**
 * A sent message's way to the agent: held while Cancel can still take the press back, so nothing has left yet,
 * queued after sending, unconfirmed when an identical arrival cannot identify its press, arrived when identified,
 * or failed when it will not enter. `sentAt` is when the host sent a message that waited for Cancel; missing, the press
 * sent it, so the press's time is the send's. `previous` is the row's press before this one, which Cancel puts back;
 * its delivery stays current while it waits. Missing when there was none. `waitsForMessage` marks a held message whose
 * Cancel has no end: the person stopped the agent, so it goes beside the next message they type.
 */
export type Delivery =
  | { state: 'held'; message: string; until: number; by: Press | null; previous?: LastAction; waitsForMessage?: true }
  | { state: 'queued'; message: string; id?: string; sentAt?: number }
  | { state: 'unconfirmed'; message: string; id?: string; sentAt?: number }
  | { state: 'arrived'; sentAt?: number }
  | { state: 'failed'; reason: string; id?: string }

/** Row `row` as it was while its message waited for Cancel, so a message the agent never read can wait again. */
export type HeldSend = { row: string; delivery: Extract<Delivery, { state: 'held' }> }

/** A message the mod sent, as builds before the shared session saved it. */
export type SentPrompt = { id: string; sessionId: string; text: string; pressedAt: number | null }

export type LocalPart = {
  kind: 'open' | 'copy' | 'refresh-prs' | 'rerun' | 'scroll'
  name: string
  /** A command only the person can run, so the row says where to run it. */
  isCommand: boolean
  /** Null until it ran, and when it worked. */
  error: string | null
  /**
   * On a page opened from a copy of another machine's files: `some` when files it loads were left out, `maybe` when it
   * names more than Inbox looked for. Missing when it has them all, and on a result an earlier build saved.
   */
  lacks?: 'some' | 'maybe'
}

/**
 * The words are built per surface when the row is drawn. `action` is the id of the action pressed, as `actionId`
 * makes it, so its button draws as out while the result is pending. Missing on a result saved before the mod kept it.
 */
export type LocalResult = {
  state: 'pending' | 'done' | 'failed'
  parts: LocalPart[]
  at: number
  pressId?: string
  action?: string
}

/**
 * A short note on a row that is not a press's result: a press that found its
 * row gone or changed.
 */
export type RowNote = { note: 'stale'; at: number }

/**
 * A reply the person began in a row's field and has not sent. `since` is when they began it, as the time of the
 * view that showed the row open, so a close the person could not have seen then holds the row in place.
 */
export type Draft = {
  text: string
  since: number
  /** The text the field opened with, as Edit's goal. A draft that still equals it holds nothing the person typed. */
  seed?: string
  /** The answers to a question's points, by point name. A comment can be blank while its field is open. */
  points?: Record<string, DraftPointAnswer>
  /** The answers that did not reach the agent and that the person changed or took back: each point's name, and when that answer was sent. */
  tookBack?: Record<string, number>
}

/**
 * The page of question `id`'s points, while it is open. `at` names the point it shows, or is null for the first one the
 * person has not answered. `isBefore` shows that point as it was. `field` is the point whose comment field is open, and
 * `on` is that point as it was when its field opened, which the comment is about.
 */
export type PointsPageUi = {
  id: string
  at: string | null
  isBefore: boolean
  field: { name: string; on: PointAnswer['on']; spot?: PointSpot } | null
}

/** A sent reply whose draft waits for the view to say how the reply went. */
export type SentReply = {
  pressId: number
  text: string
  /** The answers it carried, on a reply to a question's points. Its `text` then says how many points are answered. */
  points?: Record<string, PointAnswer>
  /** The row's last action's `at` when the reply was pressed, or null when it had none. */
  atBefore: number | null
  isConfirmed: boolean
  deliveryId?: string
  /** Whether its words left the row's draft while a host held them. They come back when the reply does not arrive. */
  isDraftCleared?: boolean
  /** The point whose open field still held its answer as the answers arrived. The others have left the draft. */
  openPoint?: string
  /** Until when its host may still take it, on a reply that an earlier run of the look sent. */
  waitsUntil?: number
}

/**
 * A sent reply as a session keeps it for the next process. A typed reply's `text` is saved only while the words are in
 * no draft: they left the field for a host that still holds them. Missing, the row's draft has the same words. A reply
 * to points is saved without `text`, which a build that knows no points would put in the field as typed words.
 */
export type SavedReply = Omit<SentReply, 'pressId' | 'text'> & { text?: string }

/** What the person typed in a session's fields and the agent has not received, by row id. */
export type TypedWords = { drafts: Record<string, Draft>; sent: Record<string, SavedReply> }

/** What one look changed in a session's `TypedWords`, by row id, so two looks on a session keep each other's words. */
export type TypedChanges = Record<string, { draft: Draft | null; sent: SavedReply | null }>
