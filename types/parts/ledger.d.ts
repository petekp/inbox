import type { SessionStatus } from './status'
import type { Closed, Item, MilestoneOffer } from './items'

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
