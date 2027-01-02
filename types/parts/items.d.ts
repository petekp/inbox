export type Item = {
  id: string
  kind: 'question' | 'task'
  /** The agent's own number or id for it ("1", "D3"), so "1. yes" maps back. */
  label: string | null
  ask: string
  /** Why the agent asked a question, from its record's `context`. A record of the open question replaces it. */
  context?: string
  /** A task's plain-language steps from its record's `steps`, such as "Wake the test phone.", shown under its ask. */
  instructions?: string
  options: string[]
  /** The option the agent recommended, exactly as `options` has it. */
  rec: string | null
  /** Why the agent recommended `rec`, as a short clause, when its record gave a reason. Cleared when `rec` changes. */
  recReason?: string
  helps: Help[]
  /** The person-prompt count when the agent asked it. */
  turn: number
  /** When the agent asked it; null for an item saved before the mod kept the time. */
  at: number | null
  /**
   * What added it: the agent's record tool, or a NEW or TODO line of the per-reply update. An item saved before the
   * mod kept this reads as 'update'.
   */
  from: 'record' | 'update'
  /** The open Codex dialog question this item copies. Only the Codex host sets it. */
  dialog?: DialogLink
  /** The inbox took it from a dialog call. With no `dialog`, it refused that call. Only the Codex host sets it. */
  isFromDialog?: true
  /**
   * The agent marked it a design choice: its options are designs or approaches it could try and show side by side.
   * Only these show Compare. An item saved before the mark kept this has none.
   */
  isDesignChoice?: boolean
  /**
   * Whether the agent said that it can do no more work until the person answers. Only a question has it. Absent when
   * the agent did not say.
   */
  stopsWork?: boolean
  /** When the agent changed whether it stops for this question while it was open, oldest first. Absent when it never did. */
  stopsWorkChangedAt?: number[]
  /**
   * When the agent last recorded it again while it was open, as it does to report a comparison, or when the pull request
   * of its row last needed something new.
   */
  reportedAt?: number
  /**
   * What picking each option does, by its label as `options` has it: from the `option_notes` of the agent's records,
   * else from a dialog question this item copies.
   */
  optionDescriptions?: Record<string, string>
  /**
   * What each option looks like, by its label as `options` has it: an absolute file path or an https link, from the
   * `previews` of the agent's records.
   */
  optionPreviews?: Record<string, string>
  /** The absolute path of the page its host wrote with every option's preview side by side. Set while one is written. */
  previewPage?: string
  /** The parts the person answers one by one, in place of `options` and `rec`: from the `points` of the agent's records. */
  points?: Point[]
  /** The milestone this question offers to start. Only the item of the ledger's `milestoneOffer` has it. */
  startsMilestone?: string
  /** The question or task of another session that its text sends the person to. It closes once that one is settled. */
  waitsFor?: WaitsFor
  /** What a pull request needs from the person. Only a row that `core/view/pr-asks-settled.ts` raised has it. */
  prAsk?: PrAsk
}

/**
 * What the row of one pull request, or of the agent's merge order, asks the person for: work the agent can take over,
 * a yes to one merge, or a yes to several in order.
 */
export type PrAsk = {
  is: 'work' | 'merge' | 'order'
  /** The pull requests, as "owner/repo#123". Only an order's row has more than one. */
  refs: string[]
  /** What they need, as the keys `core/domain/pr-ask.ts` makes. */
  needs: string[]
  /** The needs that the person dismissed and that may still stand. The row leaves when nothing else is left. */
  dismissed?: string[]
  /**
   * On an order's row, the pull requests from its start that the agent can merge now. On a merge's row it is empty while
   * the row only says why the merge was not sent, and absent otherwise.
   */
  ready?: { ref: string; headSha: string }[]
  /**
   * On an order's row, why the agent cannot merge a pull request whatever its checks say, by ref. The inbox has not read
   * it, or could not. It is a draft, it is not from this session, or the person dismissed it.
   */
  holds?: Record<string, 'unread' | 'unreadable' | 'draft' | 'elsewhere' | 'dismissed'>
}

/** Question or task `id` of session `session`, called `title` there. It was open when text `ask` was matched to it. */
export type WaitsFor = { session: string; id: string; ask: string; title?: string }

/**
 * The offer to start the milestone `item.startsMilestone`, which the agent left to the person. `item` is in the ledger's
 * `items` only while the person can act on it, as `core/view/milestone-offer-settled.ts` decides.
 */
export type MilestoneOffer = {
  item: Item
  /** Whether no later reply was read, so none says the milestone started. */
  isFromLastReply: boolean
  /** Set once a later turn did other work. The row then stays only while a press or reply on it has not arrived. */
  isOver?: true
}

/** One part of a question that asks for one decision on several things, such as one of seven design rules to approve. */
export type Point = {
  /** What it is called, in a few words. No two points of a question share one. */
  name: string
  /** What it says, as plain text, or '' when its name says it all. */
  text: string
  /** What shows it: the host's copy of a picture, or another absolute file path or https link the agent gave. */
  preview?: string
  /** Why the picture the agent gave is not shown, such as "the file is missing". */
  noPicture?: string
  /** A picture of how it looked before, which the person flips to. */
  beforePreview?: string
  /** What `preview` is a picture of: the absolute path or https link of a page the person can open. */
  opens?: string
  /** The last answer the person sent on it. */
  answer?: SentPointAnswer
  /** Set only for the text the agent reads, and never saved: the person's latest answer is on its way. */
  isAnswerComing?: true
}

/**
 * What the person said about a point. `comment` is null for an OK. `on` is the point as they saw it, so an answer to
 * one the agent changed since can be told apart.
 */
export type PointAnswer = { comment: string | null; on: Pick<Point, 'text' | 'preview'>; spot?: PointSpot }

/**
 * The place on a point's picture that a comment is about, as shares of its width and height from its top left corner.
 * `isOnBefore` is a place on the picture that Before showed. `picture` is the file of the picture it was put on, which a
 * place saved by an earlier version does not have.
 */
export type PointSpot = { x: number; y: number; isOnBefore?: true; picture?: string }

/** An answer sent by the press at `at`. `before` is the one it took the place of, which its Cancel or refusal puts back. */
export type SentPointAnswer = PointAnswer & { at: number; before?: SentPointAnswer }

/**
 * An answer the person has not sent. `replaced` is what it took the place of: under an OK, the comment that taking the
 * OK back brings back, and under a comment still being typed, the OK that comes back if the field closes blank.
 */
export type DraftPointAnswer = PointAnswer & { replaced?: PointAnswer }

/**
 * A question in a Codex `request_user_input_async` dialog: the call's `call_id`, the question's index in the call's
 * `questions`, and its title.
 */
export type DialogLink = { callId: string; index: number; question: string }

/** A question in an agent's dialog, with each option's description by its label. Codex's dialog gives none. */
export type DialogQuestion = { question: string; options: string[]; descriptions: Record<string, string> }

/**
 * A dialog question from ledger turn `turn` that an item may copy: a question of a Codex dialog, which stays open, or
 * of a dialog the person answered or dismissed in another host. `callId` and `index` name a Codex dialog question, and
 * `callId` is null in other hosts. `itemId` is the item that copies it, once linked. `answer` is what the person chose
 * in a dialog they answered; the copy closes with it.
 */
export type TurnDialogQuestion = DialogQuestion & {
  callId: string | null
  index: number
  turn: number
  itemId: string | null
  answer?: string
}

/**
 * A one-press step toward finishing an item. The mod never runs a command:
 * `run` asks Claude to run it, under the usual permission checks, and
 * `terminal` copies one that only the person can run. `computer` names
 * the other computer a `terminal` step is for, as the agent wrote it.
 */
export type Help =
  | { kind: 'open'; path: string }
  | { kind: 'copy'; text: string; name: string | null }
  | { kind: 'run'; command: string; name: string | null }
  | { kind: 'terminal'; command: string; name: string | null; computer?: string }
  | { kind: 'link'; url: string; name: string | null }

export type Closed = {
  id: string
  kind: Item['kind']
  ask: string
  label?: string
  /** The number the question's title had as it closed, which its settled row keeps. Missing when it had none. */
  number?: number
  outcome: string
  /**
   * How it closed: the person answered it, marked a task done or ran its
   * command, or dismissed it; it expired unanswered; Claude closed it with a
   * reason; or the per-reply update closed it, with an outcome the model wrote.
   */
  how: 'answered' | 'done' | 'dismissed' | 'expired' | 'claude' | 'update'
  /** The agent closed it with its `close` tool. Missing when the person or the inbox closed it, and on a record saved before the inbox kept it. */
  closedBy?: 'agent'
  at: number
  /** The item as it was while open, so it can be reopened; missing on a record saved before the mod kept it. */
  item?: Item
  /** A Done notification that may have reached the agent, so Undo cannot retract it. */
  isSentToAgent?: true
  doneNotification?: { id: string }
  /** The message that took the person's answer to the agent. A refusal of it opens the row again. */
  answerMessage?: { id: string }
  commandId?: string
  /**
   * On a question the person said No to: what it offered to do on a pull request, by its ref, as `core/domain/pr-ask.ts`
   * names each need. The pull request's row does not ask for them again.
   */
  declinedNeeds?: Record<string, string[]>
  /** When the person pressed the reply that was still on its way as the row closed. That reply is newer than `outcome`. */
  replyOnItsWayAt?: number
}
