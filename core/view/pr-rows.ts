import type { LastAction, PrCheck, PrFetchFailure, PrStatus, PrThread, PrView } from '../../types'
import { forgeName, forgeOfRef } from '../domain/forge'
import { timedOutText } from '../domain/pr-fetch'
import { baseName } from '../domain/open-targets'
import { handOffPressOf, pressesOf, withoutPrSends } from '../domain/kept-presses'
import { isFoldingPress } from '../domain/last-actions'
import { respondedAt } from '../domain/responses'
import { clipLabel, clockTime } from '../domain/text'
import { blockingChecks, cancelledChecks, failedSibling, failingChecks, listedChecks } from '../domain/pr-checks'
import {
  commentLine,
  commentParts,
  THREAD_TITLE_CHARS,
  threadWhere,
  took,
  waitingThreads,
  checkKey,
  readiness,
} from '../domain/prs'
import type { IsThreadSent } from '../domain/prs'
import { DOT } from './rows'
import { pendingDeliveryAt } from './timing'
import { PR_MARKS, RUNNING_MARK } from './help'
import type { BannerKind } from './banners'
import type { GhSync, PrSync, ViewSync } from './sync-state'
import type { RowWait } from './open-row'
import type { PrAction } from './pr-press'

export function prThreadId(pr: PrView, t: PrThread): string {
  return threadRowId(pr.ref, t.id)
}

export function prCheckId(pr: PrView, check: PrCheck): string {
  return checkRowId(pr.ref, checkKey(check))
}

export function threadRowId(ref: string, thread: string): string {
  return `${ref} thread ${thread}`
}

/** `check` is the check's `checkKey`. */
export function checkRowId(ref: string, check: string): string {
  return `${ref} check ${check}`
}

export function prMarkId(ref: string): string {
  return `pr:${ref}`
}

/** The id of the row that asks for several merges in the agent's order. */
export const MERGE_ORDER_ID = 'pr:merge-order'

const PR_ROW = /^pr:(\S+[#!]\d+)$/
const PART_ROW = /^(\S+[#!]\d+) (thread|check) (.+)$/s

/**
 * The PR of a row id that `prMarkId`, `threadRowId` or `checkRowId` made, with the comment's id or the check's
 * `checkKey` as `key`. Null for any other row, the tab's own rows included.
 */
export function prRowOf(id: string): { ref: string; part?: 'thread' | 'check'; key?: string } | null {
  if (!id.includes('#') && !id.includes('!')) return null
  const own = PR_ROW.exec(id)?.[1]
  if (own !== undefined) return { ref: own }
  const [, ref, part, key] = PART_ROW.exec(id) ?? []

  return ref !== undefined && (part === 'thread' || part === 'check') ? { ref, part, key } : null
}

/**
 * Whether a PR block draws its last press. Re-run records its result on the block as well as on the check's row, since
 * the fetch after a re-run drops the row once the run is running. While a check row of the block still holds that
 * result, only the row draws it, so the rows under the block do not move while the press is out.
 */
export function isBlockPressShown(pr: PrView, lastActions: Record<string, LastAction>): boolean {
  const result = lastActions[prMarkId(pr.ref)]?.result
  if (result?.action !== 'check-rerun') return true
  const isSamePress = (r: LastAction['result']) =>
    r !== undefined && (r.pressId !== undefined ? r.pressId === result.pressId : r.at === result.at)

  return !blockingChecks(pr).some(c =>
    pressesOf(lastActions[prCheckId(pr, c)]).some(press => isSamePress(press.result)),
  )
}

export const GH_MISSING_TEXT = 'The inbox could not find gh. It needs gh to read your PRs.'

export const GH_SIGNED_OUT_TEXT = 'gh is not signed in to GitHub. Run gh auth login so the inbox can read your PRs.'

const GLAB_MISSING_TEXT = 'The inbox could not find glab. It needs glab to read your merge requests.'

const GLAB_SIGNED_OUT_TEXT =
  'glab is not signed in to GitLab. Run glab auth login so the inbox can read your merge requests.'

const UNAVAILABLE_NOTICES = {
  'gh-missing': { kind: 'gh-missing', text: GH_MISSING_TEXT },
  'glab-missing': { kind: 'gh-missing', text: GLAB_MISSING_TEXT },
  'gh-signed-out': { kind: 'gh-signed-out', text: GH_SIGNED_OUT_TEXT },
  'glab-signed-out': { kind: 'gh-signed-out', text: GLAB_SIGNED_OUT_TEXT },
} as const

/** The notice at the top of the PRs tab for a cause that stopped the whole fetch. Its first sentence is the lead. */
export function fetchFailureNotice(f: PrFetchFailure): string {
  const forge = f.forge ?? 'github'
  switch (f.kind) {
    case 'limit':
      return f.resetsAt === null
        ? `${forgeName(forge)}'s limit is used up. The PRs refresh once it resets.`
        : `${forgeName(forge)}'s limit is used up. The PRs refresh after it resets at ${clockTime(f.resetsAt)}.`
    case 'unreachable':
      return `Could not reach ${forgeName(forge)}. The PRs show as last read.`
    case 'timed-out':
      return `${timedOutText(forge)}. The PRs show as last read.`
    case 'error':
      return `Could not read the PRs: ${f.text}. They show as last read.`
  }
}

/**
 * Why the PRs cannot be read, as the PRs tab says it once at the top, or null when nothing stops it. A missing gh
 * or glab comes first, then a sign-in, then the cause that stopped the last fetch, such as GitHub's limit.
 */
export function ghNoticeOf(
  gh: GhSync,
): { kind: Extract<BannerKind, 'gh-missing' | 'gh-signed-out' | 'gh-limited' | 'gh-failed'>; text: string } | null {
  if (gh.is === 'unavailable') return UNAVAILABLE_NOTICES[gh.why]
  if (gh.is !== 'stale') return null
  const { failure } = gh.why

  return { kind: failure.kind === 'limit' ? 'gh-limited' : 'gh-failed', text: fetchFailureNotice(failure) }
}

/** A PR's sync state; a PR the view has no read of is unavailable. */
export function prSyncOf(sync: Pick<ViewSync, 'prs'>, ref: string): PrSync {
  return sync.prs[ref] ?? { is: 'unavailable', why: 'dropped' }
}

/**
 * A PR block's status line, as `readiness` gives it, or null while the PR reads ready from a view that is not fresh.
 * "Ready to merge" shows only from a current read, so the block draws no status line until a fetch reads the PR.
 */
export function shownReadiness(
  pr: PrView,
  sync: PrSync,
  isSent: IsThreadSent,
  agent: string,
): ReturnType<typeof readiness> | null {
  const shown = readiness(pr, isSent, agent)

  return shown.status === 'ready' && sync.is !== 'fresh' ? null : shown
}

/** The line a PR block shows when its last refresh failed. */
export function prRefreshFailedText(error: string): string {
  return `Last refresh failed: ${error}`
}

/** The row ids of the tab's own presses. Each starts with `pr:`, as a PR's mark id does, so no host takes it for an Asks row. */
export const RANK_AGAIN_ID = 'pr:order'
export const PR_REFRESH_ID = 'pr:refresh'
export const CLEAR_FINISHED_ID = 'pr:finished'

export const PR_GROUP_TITLES = { threads: 'Review threads', checks: 'Failing checks', cancelled: 'Cancelled checks' }

/** A PR block's rows by group, and all of them in drawn order. A settled block draws none. */
export function prBlockRows<R>(
  pr: PrView,
  isSettled: boolean,
  rowOf: { thread: (t: PrThread) => R; check: (c: PrCheck) => R },
): { threads: R[]; checks: R[]; cancelled: R[]; rows: R[] } {
  const threads = isSettled ? [] : waitingThreads(pr).map(rowOf.thread)
  const checks = isSettled ? [] : failingChecks(pr).map(rowOf.check)
  const cancelled = isSettled ? [] : cancelledChecks(pr).map(rowOf.check)

  return { threads, checks, cancelled, rows: [...threads, ...checks, ...cancelled] }
}

/**
 * The mark before a PR row's title, its tone, and whether it says the row's work is done. `isRunning` says the look
 * draws its running mark in place of `text`, while what the row sent is sending.
 */
export type PrRowMark = {
  text: string
  tone: 'error' | 'needsYou' | null
  isDone: boolean
  isRunning: boolean
}

/** What a review thread's row says, for each look to draw in its own controls. */
type ThreadRowText = {
  /** ◆ while the thread waits on the person, or ○ under a row in Asks, whose own mark asks for it. Running while its message is sending, ○ while it is queued, then ✓. Blank while unconfirmed. */
  mark: PrRowMark
  /** Set when the row folds to one line: the agent has the thread, or its lines changed since the comment. */
  fold: { note?: string } | null
  title: string
  meta: string
  /** The presses whose state the row shows. Under a row in Asks, one that sent the whole pull request shows on that row alone. */
  last: LastAction | undefined
}

/** Where a thread is and its newest comment. `saysChanged` is for a look that draws no note beside it that says so. */
export const threadMeta = (t: PrThread, saysChanged: boolean): string =>
  [
    threadWhere(t, baseName(t.path)),
    saysChanged && t.isLinesChanged ? 'Lines changed' : '',
    t.reply ? `@${t.reply.author}: ${commentLine(t.reply.body)}` : `@${t.author}`,
  ]
    .filter(Boolean)
    .join(DOT)

export function threadRowText(
  pr: PrView,
  t: PrThread,
  lastActions: Record<string, LastAction>,
  now: number,
  isUnderAsk = false,
): ThreadRowText {
  const isSent = threadSentIn(lastActions)(pr, t)
  const isChanged = !isSent && t.isLinesChanged
  const saved = lastActions[prThreadId(pr, t)]
  const last = isUnderAsk ? withoutPrSends(saved) : saved
  const handOff = handOffPressOf(last)
  const isResting = isUnderAsk && (!isSent || handOff === undefined)

  return {
    mark: isResting ? { ...PR_MARKS.queued, isDone: false, isRunning: false } : threadMark(isSent, handOff, now),
    last,
    fold:
      isSent || isChanged
        ? t.isLinesChanged
          ? { note: `Lines changed since this comment${DOT}still open on ${forgeName(forgeOfRef(pr.ref))}` }
          : {}
        : null,
    title: clipLabel(commentParts(t.body).head, THREAD_TITLE_CHARS),
    meta: threadMeta(t, !isSent),
  }
}

/** A thread's mark: its own while it waits on the person, else the step its hand-off's message is at. */
function threadMark(isSent: boolean, last: LastAction | undefined, now: number): PrRowMark {
  if (!isSent) return { ...PR_MARKS.waiting, isDone: false, isRunning: false }
  switch (pendingDeliveryAt(last, now)) {
    case 'held':
    case 'sending':
      return { text: RUNNING_MARK, tone: null, isDone: false, isRunning: true }
    case 'queued':
    case 'waiting':
      return { ...PR_MARKS.queued, isDone: false, isRunning: false }
    case 'unconfirmed':
      return { text: '', tone: null, isDone: false, isRunning: false }
    case null:
      return { ...PR_MARKS.sent, isDone: true, isRunning: false }
  }
}

/**
 * A thread's mark where a tree's arm leads to it, in the terminal and omp. One with no mark, whose message is
 * unconfirmed, keeps its icon, so the arm never ends at an empty spot.
 */
export const treeThreadMark = (mark: PrRowMark): PrRowMark =>
  mark.text === '' ? { ...mark, ...PR_MARKS.waiting } : mark

/**
 * What a failing or cancelled check's row says. `lead` names its workflow, drawn before the check's name. A check a
 * failing sibling cancelled folds to one line that names the sibling, since Fix on that one runs this one again. A
 * check whose Fix is out folds too. `actions` are the row's buttons, as `checkActions` gives them.
 */
export function checkRowText(
  pr: PrView,
  c: PrCheck,
  actions: readonly Pick<PrAction, 'press' | 'isOut'>[],
): { mark: PrRowMark; lead: string | null; title: string; meta: string; fold: { note?: string } | null } {
  const sibling = failedSibling(pr, c)
  const isFixOut = actions.some(a => a.press.action === 'check-fix' && a.isOut)

  return {
    mark: { ...(c.bucket === 'cancelled' ? PR_MARKS.cancelled : PR_MARKS.failing), isDone: false, isRunning: false },
    lead: c.workflow || null,
    title: c.name,
    meta: checkRunText(c),
    fold: sibling
      ? { note: `Stopped when ${checkKey(sibling)} failed. Fixing that one runs this again.` }
      : isFixOut
        ? {}
        : null,
  }
}

/** How many characters of a review comment, or of its latest reply, an open thread row shows. */
export const PR_QUOTE_CHARS = 1200

/** A row's actions split into the buttons it draws and the follow-ups drawn after them, as Discuss is. */
export function splitFollowUps<A extends { isFollowUp?: boolean }>(actions: A[]): { keys: A[]; more: A[] } {
  return { keys: actions.filter(a => !a.isFollowUp), more: actions.filter(a => a.isFollowUp) }
}

function checkRunText(c: PrCheck): string {
  const ended = c.bucket === 'cancelled' ? 'Cancelled' : 'Failed'

  return c.startedAt !== undefined && c.finishedAt !== undefined
    ? `${ended} after ${took(c.finishedAt - c.startedAt)}`
    : ended
}

/**
 * Which PR rows the person handed to Claude. A thread stays sent until a
 * comment newer than the press, and one whose message failed to send never was.
 */
export function threadSentIn(lastActions: Record<string, LastAction>): IsThreadSent {
  return (pr, t) => {
    const handOff = handOffPressOf(lastActions[prThreadId(pr, t)])

    return handOff !== undefined && handOff.delivery?.state !== 'failed' && handOff.at > ((t.reply ?? t).at ?? 0)
  }
}

/** Whether a PR block draws a running mark, so the terminal and omp keep their frame timer going. */
export function isPrTabRunning(prs: PrView[], lastActions: Record<string, LastAction>, now: number): boolean {
  return prs.some(pr => waitingThreads(pr).some(t => threadRowText(pr, t, lastActions, now).mark.isRunning))
}

/**
 * The rows of the PR blocks `prs` in drawn order, each block's review threads, failing checks, then cancelled checks,
 * and whether each still waits on the person: a thread not sent to the agent, a check whose Fix was not handed off. A
 * check a failing sibling cancelled waits on that sibling's Fix, not on the person. A comment or a check run newer than
 * the person's response makes a waiting row new to them again. One GitHub gives no time does not.
 */
export function prRowWaits(
  prs: PrView[],
  lastActions: Record<string, LastAction>,
  collapsed: readonly string[] = [],
): RowWait[] {
  const isSent = threadSentIn(lastActions)
  const isCollapsed = (id: string) => collapsed.includes(id)
  const hasResponse = (id: string, newestAt: number | null | undefined) =>
    (respondedAt(lastActions[id]) ?? -Infinity) > (newestAt ?? 0)

  return prs.flatMap(pr => [
    ...waitingThreads(pr).map(t => {
      const id = prThreadId(pr, t)
      return {
        id,
        isWaiting: !isSent(pr, t),
        isCollapsed: isCollapsed(id),
        hasResponse: hasResponse(id, (t.reply ?? t).at),
      }
    }),
    ...listedChecks(pr).map(c => {
      const id = prCheckId(pr, c)
      const last = lastActions[id]
      const isFixWaiting = !isFoldingPress(id, last) || last?.delivery?.state === 'failed'

      return {
        id,
        isWaiting: failedSibling(pr, c) === null && isFixWaiting,
        isCollapsed: isCollapsed(id),
        hasResponse: hasResponse(id, c.finishedAt),
      }
    }),
  ])
}

export const PR_TONES: Record<PrStatus, 'needsYou' | 'success' | 'findings' | 'error' | null> = {
  ready: 'success',
  blocked: 'needsYou',
  waiting: null,
  draft: null,
  merged: 'findings',
  closed: 'error',
}
