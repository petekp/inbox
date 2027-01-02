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
