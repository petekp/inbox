// Built by scripts/build-types.mjs from types/parts/. Edit a part, then run the script.

/** Where a subject of the session's work stands. `done` and `dropped` close it. */
export type SubjectStatus = 'working' | 'queued' | 'waits-on-other' | 'done' | 'dropped'

/** One piece of the session's work that the person would name: a feature, a fix, a release or a stream. */
export type Subject = {
  id: string
  /** The handle the person would use, at most a few words. */
  name: string
  status: SubjectStatus
  /** Where it stands, in a few words. */
  text: string
  /** The plan a reversal replaced, shown until the person looks. */
  was: string | null
  /** The names of the subjects dropped into this one since the person last looked, shown until they look. */
  merged: string | null
  createdAt: number
  /** When its status or where it stands last changed. Code sets it; the model never writes a time. */
  changedAt: number
  closedAt: number | null
  /**
   * When a SET or NEW last opened it again after it closed, or the earlier opening of open work a DROP moved into it.
   * Absent while neither happened, when `createdAt` is when it opened.
   */
  openedAt?: number
  /**
   * When an unchanged SET last kept it working or waiting after it had gone a day without a change. The call's
   * <idle> block leaves it out for a day after. Absent in a Status an earlier build saved.
   */
  keptAt?: number | null
  /** What must still happen before the person has this finished work. Absent when they have it or nothing says. */
  stillNeeds?: string
  /** The subject a DROP moved this one's work into. A subject with one never shows. */
  into: string | null
}

/**
 * What kind of work runs apart from the session's own turn. A background command or a Monitor task is not a child: a
 * delegate or subagent it watches has a row of its own, and a step it runs belongs to its subject's row.
 */
export type ChildKind = 'subagent' | 'workflow' | 'delegate'

/** Work that runs apart from the turn. Code sets every field from the host's events except `subjectId`, which the Status call links. */
export type Child = {
  id: string
  /** The host's handle for it: a tool call id, a task id or a delegate's Herdr name. */
  ref: string
  kind: ChildKind
  name: string
  subjectId: string | null
  startedAt: number
  endedAt: number | null
  /** When it last did anything, from its start. Null in a Status an earlier build saved. */
  lastActivityAt: number | null
  /**
   * What a delegate does: `working` once this session prompted it or Herdr showed it working, `blocked` while Herdr
   * shows it at a question or an approval, and `finished` once Herdr shows it ready after it worked. Null for other
   * kinds, and for a delegate nothing has shown working yet.
   */
  delegateState: DelegateState | null
  /** A delegate's last note, which Herdr shows beside its terminal. Missing or null until one reports it. */
  summary?: string | null
  /** When a LINK line last moved it from one subject to another. What its session asked before then was about the other. */
  movedAt?: number
}

/** The top of the Status page: what the session is focused on now. */
export type StatusHead = {
  /** A short name for the focus, like a subject's name. */
  title: string
  /** One line on what the session is doing about it. Empty until the Status call writes one. */
  description: string
  /**
   * When the Status call wrote the description. A subject created after it is not what the description was written
   * about. Absent in a head an earlier build saved, and in a head with no description.
   */
  describedAt?: number
}

export type DelegateState = 'working' | 'blocked' | 'finished'

/** Who set the goal: the Status call, from the session's work, the person, by typing it, or the agent, with `set_milestones`. */
export type GoalSource = 'inferred' | 'typed' | 'agent'

/** The outcome the session's work is for. The Status call sets and replaces an inferred goal, the person types one, and the agent sets one with `set_milestones`. */
export type StatusGoal = {
  text: string
  setAt: number
  /** When every milestone was first done together. Code sets it, and the goal stays until a next goal replaces it. */
  metAt: number | null
  /** The goal this one replaced, shown until the person looks. */
  was: string | null
  /** Whether the milestones still belong to an earlier goal, until a Status call after this goal was set has written. */
  isAwaitingMilestones: boolean
  source: GoalSource
  /**
   * When the agent last set the milestones with `set_milestones`, under its own goal or one the person typed. While it
   * is present, only the agent adds, renames, orders or drops them.
   */
  agentSetAt?: number
  /** The agent has read that the work left the milestones it set. If a turn then ends with them unchanged, they become the Status call's. */
  isAgentToldLeft?: true
  /**
   * When the agent had last set the milestones, after a turn ended with them released to the Status call. The next answer
   * that read the release gives them back to the agent when it shows their work resumed, and drops this either way.
   */
  releasedSetAt?: number
  /** The goal's words before the person edited them over the agent's milestones, until the agent has read of the change. */
  editedFrom?: string
  /** What the work made, for the person to open once the goal is met. Absent when the agent gave none. */
  result?: GoalResult
}

/** The picture of what the work made, as the host copied it, with its size in pixels. */
export type ResultPicture = { path: string; width: number; height: number }

/** What the work made that the person can open: a web link, an app's link or a file, as the agent gave it with `set_milestones`. */
export type GoalResult = {
  open: string
  /** Null when the agent gave none, or its host could not keep the one given. */
  picture: ResultPicture | null
  /** When the agent last gave any of it. */
  at: number
  /** When the agent first gave this page, once it gives a new address of it with no new picture. */
  firstGivenAt?: number
  /** Set for an app, a program, a folder or a file that Inbox only shows in Finder. */
  isShownInFinder?: true
}

/** What is left of an open milestone, which the page shows as a step. The Status call writes it. */
export type StepLine = {
  /** Who acts, in order: `agent`, `person`, or the name of someone outside the session. Empty when nothing says. */
  who: string[]
  /** The work to do, as a short label. */
  work: string
  /** What is left and who acts after it. Empty when the line gave none. */
  next: string
  /** When the Status call wrote it. It holds until the milestone changes after that. */
  at: number
}

/** A choice the agent made without asking the person. */
export type Decision = {
  at: number
  what: string
  /** The reason the agent gave. Empty when it gave none. */
  why: string
  /** When the session counted it as seen. Absent until then, and for one an earlier build counted. */
  seenAt?: number
  /** Set once its own line was on the page for `LOOK_MIN_MS`, in the open list of these choices. */
  wasListed?: true
  /** When a look first showed the line that counts it. */
  lineSeenAt?: number
}

/** An outcome the goal needs. The Status call writes and moves it by id, as it does a subject. */
export type Milestone = {
  id: string
  name: string
  status: SubjectStatus
  /** Where it stands, in a few words. */
  text: string
  /** The plan a change replaced, shown until the person looks. */
  was: string | null
  changedAt: number
  closedAt: number | null
  /** When a NEXT line last moved it ahead of the other queued milestones. It marks the milestone changed, but is no progress, so `changedAt` keeps its time. */
  madeNextAt?: number
  /** When an answer set it open while it moved some of its open work away. Linked work closed by then does not close it. */
  keptOpenAt?: number
  /** What is left of it, as the Status call last wrote. Absent until it writes one, and in a Status an earlier build saved. */
  step?: StepLine
  /** What must still happen before the person has this finished outcome. Absent when they have it or nothing says. */
  stillNeeds?: string
  /** The agent gave it as done with `set_milestones`, so a Status line does not open it again. */
  isDoneByAgent?: true
}

/** What a subject serves: one milestone by its id, or `none` for work the goal does not need. */
export type Serves = string | 'none'

/**
 * Why code did not apply the last answer's GOAL or RETIRE line. The next Status call reads it, with the reason
 * written out as it stands then, so the call can fix the cause.
 */
export type GoalRefusal = {
  line: 'goal' | 'retire'
  why:
    /** The person typed the goal, and it is not met. */
    | 'typed'
    /** The agent set the goal and its milestones, and it is not met. */
    | 'agent-set'
    /** RETIRE on a met goal, which stays until the next goal is set. */
    | 'met'
    /** A subject linked to an open milestone is still open. */
    | 'work-open'
    /** The goal moved forward under `GOAL_LEFT_MS` ago. */
    | 'moved'
    /** No open subject is outside the goal, so there is no work for a new one. */
    | 'no-work'
    /** The only open work the GOAL line gives the new goal is idle, as a leftover from before the last goal was met. */
    | 'idle-work'
    /** The GOAL line restates the goal, the goal before it or a removed goal. */
    | 'restates'
    /** The GOAL line names under `MILESTONES_MIN` milestones. */
    | 'few-milestones'
  /**
   * For a GOAL line that cut part of the goal, the ids of the open subjects it held that the line neither kept under a
   * milestone it named again nor marked as work the goal does not need.
   */
  unplaced?: string[]
}

/** A goal the person removed, with its milestones and the links to them, so Undo can bring it back. */
export type GoalRemoved = {
  goal: StatusGoal
  /** When the person removed it. Undo and a second Remove of the same goal make a removal with a new time. */
  removedAt: number
  milestones: Milestone[]
  serves: Record<string, Serves>
  askSubjects: Record<string, string[]>
  prSubjects: Record<string, string[]>
}

/** A goal the Status call saved for the person to start next. Nothing starts until they press Start this. */
export type GoalSuggestion = {
  text: string
  /** What in the session makes it worth doing next, in one line. */
  evidence: string
  /** The names of the milestones it would take, in order. */
  steps: string[]
}

/** What the page held when the person started a suggestion, so Undo can bring it back. */
export type GoalStarted = Pick<
  SessionStatus,
  'goal' | 'goalRemoved' | 'milestones' | 'serves' | 'askSubjects' | 'prSubjects'
> & {
  /** The `setAt` of the goal it started. */
  startedAt: number
}

/** The Status tab's list. The Status call changes it by id; code keeps the order and every time. */
export type SessionStatus = {
  /** Null until the Status call writes it. */
  head: StatusHead | null
  subjects: Subject[]
  children: Child[]
  /** The subjects and milestones each ask holds up, by the ask's item id, in the order the Status call linked them. */
  askSubjects: Record<string, string[]>
  /** The subjects and milestones whose work waits on each open PR, by the PR's ref, in the order the Status call linked them. */
  prSubjects: Record<string, string[]>
  nextId: number
  nextChildId: number
  goal: StatusGoal | null
  /** The name keys of goals the person removed, newest last, so the call does not set them again. */
  removedGoals: string[]
  /**
   * The goal the person last removed, while Undo can bring it back: until a goal is set or the answer of a Status call
   * that read this removal applies.
   */
  goalRemoved: GoalRemoved | null
  milestones: Milestone[]
  /**
   * The newest finished milestones of goals that changed since, oldest first, for what tells the person what finished
   * while they were away. One the person does not have yet has `stillNeeds`, which a later DONE line changes. Absent until a goal with one changes, and in a Status an earlier build saved.
   */
  pastSteps?: Milestone[]
  nextMilestoneId: number
  /** What each subject serves, by subject id, as the Status call linked them. A subject with no entry is not linked yet. */
  serves: Record<string, Serves>
  /** Why the last applied answer's GOAL or RETIRE line was not applied. Null when it was, or when the answer wrote none. */
  goalRefused: GoalRefusal | null
  /**
   * The goal, open subjects and open asks when the Status call last answered `GOAL: -` while asked for the next goal,
   * or when the person removed the goal. While they stay the same, an answer with no GOAL line is not asked once more.
   * Absent in a Status an earlier build saved.
   */
  noGoalFor?: string | null
  /**
   * The open subjects when the person removed the goal. While they stay the same, the agent sets a goal only when the
   * person asked for it. Absent once they changed or a goal is let go another way, and before the first removal.
   */
  goalRemovedFor?: string
  /**
   * The goals the Status call last suggested, the strongest first, kept while no goal runs or Undo can take the started
   * one off. `suggestionsFor` says which of them the page offers. Absent with none, and in a Status an earlier build saved.
   */
  suggestions?: GoalSuggestion[]
  /** Set while Undo can take off the suggestion the person started: until an answer applies from a call that read it. */
  goalStarted?: GoalStarted
  /**
   * The started suggestions the person took off with Undo, oldest first. Neither the agent nor the Status call may set
   * one again on its own, though the page still suggests it. One goes once the person starts it, types it or asks the
   * agent for it. Absent with none.
   */
  undoneGoals?: { text: string; setAt: number }[]
  /** The choices the agent made alone, oldest first. Absent until the Status call writes one, and in a Status an earlier build saved. */
  decided?: Decision[]
  /** The person has seen each choice in `decided` made at this time or before it. Absent until they have seen one. */
  decidedSeenAt?: number

  /** When the person last looked: the last time a look ended. Null before the first look. */
  lastLookAt: number | null
  /**
   * The subjects and finished milestones the last look did not show since they last changed, and the finished delegates
   * it did not show since they finished, each with when the person last saw it, or null for never. All other work that
   * changed by `lastLookAt` counts as seen.
   */
  missedInLastLook: Record<string, number | null>
  /**
   * The look in progress, while the Status tab is shown. Null otherwise. `listInput` is the person's use of the page, as
   * the tab last sent it to a host whose messages reach another process.
   */
  look: { startedAt: number; listInput?: { since: number; last: number; isOnNote?: true } | null } | null
  /**
   * When the last Status call whose answer applied read this Status. Each delegate that finished after it is listed to
   * the next call, so every finish reaches the call once. Null before the first.
   */
  lastCallReadAt: number | null
  /**
   * `lastCallReadAt` of the last such call that read a finished reply, not one that ran during a turn. Absent before the
   * first. Only these calls decide which goal a `GoalResult` belongs to, since a turn's goal is often named after it ends.
   */
  lastReplyCallReadAt?: number
  /**
   * What the agent made while the session had no goal. The next goal the Status call or the agent sets takes it. Absent
   * once one did, or once a Status call that read it after a reply set none.
   */
  resultWaiting?: GoalResult
  /** When a Status call last changed what the page says. Null before the first change this build saw. */
  changedAt: number | null
  /** The Status calls since `changedAt` that read agent activity and changed nothing on the page. */
  quietCalls: number
}

/**
 * The folder a session runs in, and its branch and the GitHub repository of its remotes, as "owner/name", when the host
 * last read them (`core/domain/gh.ts:gitPlaceIn`). A host keeps the first folder it saves until the session moves away
 * from it or that folder is gone. `repo` is null when no remote is on GitHub, and absent from a place saved before
 * hosts read it. `remotePaths` are the paths of all its remotes, as "owner/name" in lower case, such as a fork's and its
 * upstream's, and absent when `repo`'s is the only one.
 */
export type Place = { folder: string; branch: string | null; repo?: string | null; remotePaths?: string[] }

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

export type Finding = {
  id: string
  kind: 'issue' | 'opportunity'
  title: string
  detail: string
  /** The file it is about, as Claude gave it. */
  path: string | null
  at: number
  /** The item that replaced this finding by asking about it. A finding closed as "asked as iN" reopens when that item closes with the work undone. */
  askedAs?: string
  /** When the question that had replaced it closed with the work undone, which reopened it. */
  reopenedAt?: number
  /** The item whose close restored this finding. Null if an old save had no unique match before Undo or pruning. */
  reopenedBy?: string | null
}

export type ClosedFinding = Finding & Pick<Closed, 'how' | 'outcome'> & { closedAt: number }

export type PrCheck = {
  name: string
  bucket: 'pass' | 'fail' | 'cancelled' | 'pending' | 'skip'
  url: string | null
  /** The GitHub Actions workflow that ran it, such as "CI". Absent for a commit status, and on a check saved before the mod kept it. */
  workflow?: string
  /**
   * The GitLab pipeline that ran it, by number, which its log's link does not name. Absent on GitHub, whose link
   * names its workflow run.
   */
  run?: string
  /** When it started and finished, in ms; absent when GitHub gave no time. */
  startedAt?: number
  finishedAt?: number
}

export type PrThread = {
  id: string
  author: string
  /** The thread's latest comment, when anyone answered the first. Its `at` is as the thread's. */
  reply: { author: string; body: string; url: string; at: number | null } | null
  /** Someone other than the viewer wrote its last comment, so it waits on them. */
  isWaiting: boolean
  isOutdated: boolean
  /**
   * Outdated, and no one else replied after the PR's latest commit: a later
   * commit changed the lines it was on, and nothing since says that left it unfixed.
   */
  isLinesChanged: boolean
  path: string
  line: number | null
  body: string
  url: string
  /** When its first comment was written; null when GitHub gave no time, or for a thread saved before the mod kept it. */
  at: number | null
}

export type PrView = {
  /** "owner/repo#123" on GitHub, "host/group/project!123" on GitLab */
  ref: string
  number: number
  title: string
  url: string
  isDraft: boolean
  state: string
  base: string
  mergeable: string
  reviewDecision: string
  checks: PrCheck[]
  threads: PrThread[]
  /** Whether the person running gh wrote the PR; null when GitHub's answer did not say. */
  isYours: boolean | null
  /** Whether a fetch has found the PR open since the tab began tracking it; for a view saved before this field, whether that view was open. */
  wasSeenOpen: boolean
  /** Why the last fetch failed; the rest is from the fetch before. */
  error: string | null
  /** When a fetch last read the PR's state from GitHub. Absent on a view saved before the inbox kept it. */
  fetchedAt?: number
  /** The PR's head commit at the last fetch. Absent on a view saved before the inbox kept it. */
  headSha?: string
  /**
   * Why GitLab will not merge the merge request yet, when no other field shows it: its words, as "needs a rebase", and
   * whether the person or their agent clears it, as with a rebase, or it waits on someone else, as with a lock. Absent
   * on a GitHub PR, and when nothing else stops the merge.
   */
  mergeBlocker?: { text: string; isOnPerson: boolean }
  /**
   * When the newest review request still open on the PR was made. Absent when none is open, only bots are asked, the
   * person running gh is asked, or GitHub gave no time, on a GitLab merge request, and on a view saved before the inbox
   * kept it.
   */
  reviewRequestedAt?: number
  /** When a fetch first read the PR ready to merge at its present head commit. Absent while it is not ready. */
  readySince?: number
}

/** Where a PR stands, as its block's status line names it. `core/domain/prs.ts:readiness` reads it. */
export type PrStatus = 'ready' | 'blocked' | 'waiting' | 'draft' | 'merged' | 'closed'

/**
 * What a ranked PR's block showed: its status, read without sent threads, and the ids of its waiting threads and the
 * `checkKey`s of its failing and cancelled checks.
 */
export type RankedPrStatus = { status: PrStatus; threads: string[]; failing: string[] }

/**
 * The PRs an agent ranked, first to last, as "owner/repo#123", with its short name for the order, as "Merge in this
 * order", the reason it gave for the order, the agent's name, as "Claude", and when it set it. `statuses` holds each
 * ranked PR's status from the first view the tab had of it once the order was set. It is null on an order saved before
 * the inbox kept statuses, which never reads as changed. `dismissed` holds the ranked PRs the person dismissed from the
 * tab, which keep their place in `refs` for Undo.
 */
export type PrOrder = {
  refs: string[]
  label: string | null
  why: string | null
  statuses: Record<string, RankedPrStatus> | null
  dismissed: string[]
  by: string
  at: number
}

export type Ledger = {
  /** The session's Status page; null until the Status call writes one. Saved as `overview`, the tab's earlier name. */
  overview: SessionStatus | null
  items: Item[]
  closed: Closed[]
  findings: Finding[]
  /** Findings that closed, oldest first. Kept apart from `closed`, which the model-read texts list. */
  closedFindings: ClosedFinding[]
  /** PRs this session created or linked, as "owner/repo#123", until the person dismisses one. The PRs tab leaves out those `isLeftOut` names. */
  prs: string[]
  /** The PRs a `gh pr create` or `glab mr create` of this session made, which the tab keeps whoever GitHub says wrote them. Absent when none. */
  madePrs?: string[]
  /** PRs a reply linked in repositories the session does not work in, as `withReplyLinks` says. The PRs tab leaves them out, and a task naming one still opens it. Absent until a host has read the session's folder. */
  otherPrs?: string[]
  /** The PRs the person's messages named by a link or with their repository, oldest first. Absent when none. */
  personPrs?: string[]
  /** Repositories the session pushed to, made a PR in, had a branch PR in or moved from, as paths without a host. Absent when none. */
  workPaths?: string[]
  /** The order the agent set for the PRs tab with `order_prs`, or null for the tab's own order. The tab also shows the PRs it ranks, which are not in `prs` unless the session linked them. */
  prOrder: PrOrder | null
  /** The offer to start the next milestone. Absent when there is none. */
  milestoneOffer?: MilestoneOffer
  nextId: number
  /** How many prompts the session has recorded, from the person or from another agent. */
  turn: number
  /** The turns the person started, by typing or by a press, oldest first. Holds only the newest ones. */
  personTurns: number[]
  /** The turn whose reply added the newest items; 0 when none. */
  batchTurn: number
  /** How many answers of the inbox model have been applied, including answers that changed nothing. */
  updates: number
}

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
 * catch-up's conversation, with `isRetry` when its first answer held no operation. The away call reads the saved work
 * and the replies kept for a person who is away.
 */
export type CallKind =
  | { call: 'ledger'; reads: 'reply'; isRetry: boolean }
  | { call: 'ledger'; reads: 'catch-up' }
  | { call: 'status'; reads: 'reply' | 'mid-turn' | 'catch-up'; isRetry: boolean }
  | { call: 'away'; reads: 'absence' }

/** A call whose failures and answers the session records. The away call keeps its outcome with its sentences. */
export type RecordedCallKind = Exclude<CallKind, { call: 'away' }>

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
  call: RecordedCallKind['call'] | null
  reads: RecordedCallKind['reads'] | null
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
  reads: RecordedCallKind['reads']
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
  listInput?: { since: number; last: number; isOnNote?: true } | null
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
  presence: Presence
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
  callFailures: Record<RecordedCallKind['call'], CallRecord>
  /** The inbox model's latest answer to the ledger call and to the Status call, null before the first. */
  lastAnswers: Record<RecordedCallKind['call'], CallAnswer | null>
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
   * later build. A field of this build that the agent sends joins them. Null when the session does not know them, as in
   * a session saved before they were kept.
   */
  toolFields: ToolFields | null
}

/** The input fields of each inbox tool, by the tool's name. */
export type ToolFields = { record: string[]; close: string[]; order_prs: string[]; set_milestones?: string[] }

/** What a look sets once. Each value is a difference on purpose in docs/looks.md. */
export type LookConfig = {
  /** Running marks drawn as text frames, which need a wake per frame, or pulsed by the look itself. */
  runningMarks: 'frames' | 'pulse'
  /** A title tint drawn in steps, once at its end, or animated by the look itself. */
  titleTint: 'steps' | 'end' | 'self'
  /** Undo timed from the session's close, or from the look's first read of the settled row. */
  undoClock: 'session' | 'first-read'
  /** Whether the look's clicks carry the system's click count, so `ClickRun` judges a second click and no click needs the press guard. */
  countsClicks: boolean
  /**
   * Set when the app can stop a send without an error. A row whose reply it stopped still offers its answers, so they
   * act while the reply counts as out.
   */
  canLoseSends?: true
}

/** What the host last said about itself. */
export type HostFacts = {
  isFetchingPrs: boolean
  /** Something in the Asks tab's place waits on the person: a stop, an unreadable conversation, a host not heard. */
  hasAsksBlocker: boolean
  lastTypedMessageAt: number | null
  /** Rows that arrive move the person to no other tab, as on a coordinator's page, whose tabs hold other sessions' rows too. */
  keepsTab?: boolean
  /** Whether a row of a session the coordinator runs waits, or `unread` when one not read yet may have one. */
  runAsks?: 'waiting' | 'unread' | 'none'
}

export type InputKind = 'click' | 'key'

/**
 * A row tab's cursor. `id: null` means no row was picked, so the first waiting row opens. `index` is the row's place
 * among the tab's rows at the last read, or -1 for an id that is not a row, such as a fold line a look selects.
 * `guard` is the input that opened the row, which a second press by the same input cannot land on for
 * `PRESS_GUARD_MS`. `startedOn` names the row when that input was on its own title, which can then turn it again.
 * `pressMovedAt` is when the person's own press closed or replied on the row the cursor was on and so moved it here,
 * which holds off keys for as long. A cursor the person moved has none. `isByItself` says that a read moved it here.
 */
export type UiCursor = {
  id: string | null
  index: number
  guard: { by: InputKind; at: number; startedOn?: string } | null
  pressMovedAt?: number
  isByItself?: true
}

export type PressOut = {
  pressId: number
  rowId: string
  tab: Tab | PageTab
  action: string
  isReply: boolean
  at: number
  /** The `at` of the row's last action when it was pressed, or null when it had none. Missing on a press an older version saved. */
  atBefore?: number | null
  /** The row's last action when it was pressed, as `lastActionKey` gives it, so a look can tell when a view shows the press. */
  lastBefore: string
  /** The input that pressed. A click that closes its row guards the row the cursor moves to. */
  by: InputKind
  /** What the row asked when it was pressed, as `askedOf` hashes it. Missing on a PR's row and a press an older version saved. */
  asked?: string
  /** The person made another press on the goal since, so this press made again is a new one. */
  isFollowed?: boolean
}

/** A look's interaction state, which the shared controller in `core/view/ui-controller.ts` keeps. */
export type UiState = {
  config: LookConfig
  host: HostFacts

  tab: Tab | PageTab
  isHelpShown: boolean
  shownSince: number | null
  /** The times since `shownSince` when the person could not see the tab. The last one has no end while they cannot. */
  timesAway: { from: number; to: number | null }[]
  isVisible: boolean
  isOpening: boolean
  /** The next read moves to Asks if a row waits there. */
  opensOnAsks: boolean
  /** When the person last left the look, or null when they never did. */
  leftAt: number | null
  rowsSeen: Partial<Record<Tab, string[]>>
  heldArrivals: Partial<Record<Tab, string[]>>
  /** Each new row's tab, and when its tab first showed it, or null until then. */
  newRows: Record<string, { tab: string; shownAt: number | null }>
  /** When the look first saw each closed row and each done press result, for their tints. */
  closedSeen: Record<string, number>
  /** The press results the look saw before they were done, so a tint starts once one is. */
  pendingResults: string[]

  selection: Record<Tab, UiCursor>
  statusSelection: string | null
  waitingSeen: Partial<Record<Tab, string[]>>
  /** The row each tab opened by itself at the last read. Missing on a state saved before the inbox kept it. */
  openedByItself?: Partial<Record<Tab, string | null>>
  /**
   * The row the pane draws open, and the closed rows still in place that were open as they closed. Their titles keep
   * the line they were on. Missing on a state saved before the inbox kept it.
   */
  openRows?: { open: string | null; closed: string[] }
  heldClose: Partial<Record<Tab, string>>
  /** The row an Undo brings back, which the cursor selects once it waits again, guarded when a click pressed Undo. */
  restoring: {
    id: string
    at: number
    by: InputKind
    reply?: string
    points?: Record<string, PointAnswer>
    /** The `at` of the held press that carried `points`. */
    heldAt?: number
  } | null
  collapses: Record<string, { isCollapsed: boolean; at: number }>
  /**
   * The rows the person put off for later that no session saves a fold of, by id, with what each said then. Missing
   * while there are none.
   */
  putOff?: Record<string, string>
  /**
   * The row whose reply waits on the agent that the person opened on `tab`. Such a row draws collapsed until they open
   * it, and folds again once the cursor leaves it.
   */
  handOffOpened: { tab: Tab; id: string } | null
  /**
   * The row with the cursor that the person last replied on, and the reply's press. The cursor moves on once the host
   * takes the reply. Null once the cursor leaves the row, a field opens, another press goes out or the reply is refused.
   */
  repliedOn: { tab: Tab; id: string; pressId: number; by: InputKind } | null
  statusUnfolded: string[]
  /**
   * The choices the agent made alone that the line counting them opened to, by id: since when each one's own line has
   * been in view, or null while it is not, and whether the host was told that it was long enough to count. Missing while
   * there are none.
   */
  choiceLines?: Record<string, { since: number | null; isTold: boolean }>
  optionsShown: string[]

  typing: string | null
  /** The question whose points page is open. Null, or absent, while none is. */
  pointsPage?: PointsPageUi | null
  drafts: Record<string, Draft>
  discarded: Record<string, number>
  /** While the sample shows, what the person typed in the real inbox. The rows of both can share an id. */
  beforeDemo?: Pick<UiState, 'drafts' | 'discarded' | 'sentReplies'> | null
  pressesOut: Record<number, PressOut>
  nextPressId: number
  sentReplies: Record<string, SentReply>
  notes: Record<string, RowNote>
  /** Why a press on each row failed, with what the row asked when it was pressed, as `PressOut` has it. */
  errors: Record<string, { text: string; at: number; asked?: string }>
  notice: { text: string; at: number; isError: boolean } | null

  /** When the person's use of the list began and when it last went on, and whether the pointer rests on the Status page's note or on the choices above it. */
  listInput: { since: number; last: number; isOnNote?: true } | null
  undoSeen: Record<string, number>

  demoReplies: { pressId: number; dueAt: number }[]
}

declare module 'claude-code' {
  interface PluginState {
    inbox: {
      /** The Claude Code theme in use, such as `dark` or `light-ansi`; '' until read. */
      theme: string
      /** The drawn conversation's session. `revision` counts its writes. */
      session: Session & { revision: number }
      away: Away
      /** The pane's interaction state for the drawn conversation, as the shared controller keeps it. Null until first used. */
      ui: UiState | null
      dialogs: Dialog[]
      /** The fold under the pointer on desktop: an Asks fold's kind, or `status-` and a Status fold's id. */
      foldHover: string | null
      /** The sample entries the band and pane show instead of the session's own, while `/inbox demo` is on. */
      demo: DemoCopy | null
      /** Whether `/inbox demo recording` started the demo, which then leaves out the notices that mark its samples. */
      isDemoRecording: boolean
      /** The conversation whose saved session the store could not read. Saves skip it until a read succeeds. */
      unreadable: string | null
      /** A fresh value redraws the pane, as when a row's note or a Queued label is due. */
      redraw: number
      /** A fresh value redraws only the pane, for the next frame of a running mark. */
      runningFrame: number
      /** A fresh value asks the inline pane again, so its tab column reads where the window stands after the engine's own scrolls. */
      railCheck: number
      /** The line the person sees under each inbox tool call that has one, by the call's `tool_use_id`. */
      personLines: Record<string, string>
      /** Builds before the shared session kept the session in these fields. `upgradeDrawn` moves them into `session`. */
      ledger: Ledger
      presence: OldPresence
      prViews: PrViews
      stop: Stop | null
      lastActions: Record<string, LastAction>
      sent: SentPrompt[]
      untrackedSent: { sessionId: string; text: string }[]
      /** Builds before the shared controller kept the pane's state in these fields. `upgradeState` moves them into `ui`. */
      tab: Tab
      page: PageTab | null
      selection: Record<Tab, Cursor>
      statusSelection: string | null
      typing: string | null
      drafts: Record<string, Draft>
      discarded: Record<string, number>
      shown: { tab: Tab | PageTab; isDemo: boolean; since: number } | null
      notes: Record<string, RowNote>
      statusUnfolded: string[]
      optionsShown: string[]
      isHelpShown: boolean
    }
  }
}

// Built by scripts/build-tool-inputs.mjs from the schemas in core/runtime/tools.ts. Edit a schema, then run it and
// scripts/build-types.mjs.

declare module 'claude-code' {
  /** The arguments of the agent's tools, as their schemas in `core/runtime/tools.ts` give them. */
  interface McpToolInputs {
    mcp__inbox__record: {
      id?: string
      kind: 'question' | 'task' | 'finding'
      ask?: string
      context?: string
      options?: string[]
      points?: string[]
      option_notes?: string[]
      previews?: string[]
      rec?: string
      why?: string
      steps?: string[]
      design_choice?: boolean
      stops_work?: boolean
      finding_kind?: 'issue' | 'opportunity'
      title?: string
      detail?: string
      path?: string
    }
    mcp__inbox__close: {
      id: string
      answer?: string
      reason?: string
    }
    mcp__inbox__order_prs: {
      repo?: string
      numbers: number[]
      label?: string
      why?: string
    }
    mcp__inbox__set_milestones: {
      goal?: string
      milestones?: { id?: string; name: string; status?: 'done' | 'working' | 'queued' }[]
      remove?: string[]
      user_asked?: boolean
      open?: string
      picture?: string
    }
  }
}
