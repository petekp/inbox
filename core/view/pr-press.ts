import type { LastAction, Ledger, PrCheck, PressKind, PrThread, PrView } from '../../types'
import type { Effect } from './press-reducer'
import type { PrActionId, RowPress } from '../domain/presses'
import { isAgain, outAction, pressFeedbackIn, pressOutAction, WORKING_LABELS } from './feedback'
import { isRetryRefused, sessionKeyOf, type OutsideSession } from './rows'
import type { ActionEmphasis, SessionKey } from './rows'
import type { Feedback, PressState } from './feedback'
import { CLEAR_FINISHED_ID, checkRowId, prMarkId, PR_REFRESH_ID, RANK_AGAIN_ID, threadRowId } from './pr-rows'
import { failedSibling, isSameRun, runOf } from '../domain/pr-checks'
import { checkKey } from '../domain/prs'
import {
  checkLinkOf,
  forgeOfRepo,
  gitlabParts,
  glabHostname,
  prLinkOf,
  prName,
  prNoun,
  prPageOf,
} from '../domain/forge'
import { PR_READ_WAIT_MS } from './timing'

/** Fetches every PR the session tracks. */
export const PR_REFRESH: Effect = { kind: 'refresh-prs', name: 'PRs' }

export type PrPress =
  | { action: 'thread-address' | 'thread-draft' | 'thread-discuss' | 'thread-open'; ref: string; thread: string }
  | {
      action: 'pr-conflicts' | 'pr-ask-review' | 'pr-address-all' | 'pr-merge' | 'pr-open' | 'pr-dismiss' | 'pr-undo'
      ref: string
    }
  /** `check` is the check's `checkKey`. */
  | { action: 'check-fix' | 'check-rerun' | 'log'; ref: string; check: string }
  /** The tab's own presses, on its lines above the PR blocks. */
  | { action: 'pr-rank-again' }
  | { action: 'pr-refresh' }
  | { action: 'pr-clear-finished' }

export function isPrPress(p: RowPress | PrPress): p is PrPress {
  return 'ref' in p || p.action === 'pr-rank-again' || p.action === 'pr-refresh' || p.action === 'pr-clear-finished'
}

/**
 * A press's outcome as the runner applies it: the ledger after it, the last
 * action of each row it records on, the rows whose last action it removes, and
 * the effects to perform. `stale` when its row is gone or changed.
 */
export type Applied =
  | { ledger: Ledger; lasts: Record<string, LastAction>; drop: string[]; effects: Effect[]; reopenedId?: string }
  | { stale: true }

type OpenEffect = Extract<Effect, { kind: 'open' }>

export function commentEffect(pr: PrView, t: PrThread): OpenEffect {
  const target = prLinkOf(t.reply?.url, pr.ref) || prLinkOf(t.url, pr.ref)

  return target ? { kind: 'open', target, name: 'the comment' } : prPageEffect(pr)
}

export function prPageEffect(pr: PrView): OpenEffect {
  return { kind: 'open', target: prPageOf(pr.url, pr.ref), name: prName(pr.ref, pr.number) }
}

export function logEffect(pr: PrView, check: PrCheck): OpenEffect {
  const target = checkLinkOf(check.url, pr.ref)

  return target ? { kind: 'open', target, name: 'the log' } : prPageEffect(pr)
}

export const RERUN_LABEL = 'Re-run'

/**
 * The re-run a cancelled check offers, or null when it offers none: it is not cancelled, another app ran it, or a
 * failing check shares its run. A failing job cancels the other jobs of its run, so that run needs Fix first.
 */
export function rerunEffect(pr: PrView, c: PrCheck): Extract<Effect, { kind: 'rerun' }> | null {
  const run = c.bucket === 'cancelled' ? runOf(c) : null
  if (!run) return null

  return failedSibling(pr, c) ? null : { kind: 'rerun', ...run, name: c.workflow || c.name }
}

/** The other checks of `c`'s run that offer Re-run too, since one re-run covers them all. */
export function sameRunChecks(pr: PrView, c: PrCheck): PrCheck[] {
  const run = runOf(c)

  return run ? pr.checks.filter(o => checkKey(o) !== checkKey(c) && isSameRun(run, runOf(o)) && rerunEffect(pr, o)) : []
}

/**
 * The gh arguments that re-run a workflow run's failed and cancelled jobs, and the jobs that need them. GitHub keeps
 * the jobs that passed, and refuses the re-run while the run is still running. On GitLab, the glab arguments that
 * retry a pipeline's failed and cancelled jobs.
 */
export function rerunArgs(e: Extract<Effect, { kind: 'rerun' }>): string[] {
  if (forgeOfRepo(e.repo) === 'github') return ['run', 'rerun', e.run, '--failed', '-R', e.repo]
  const { host, path } = gitlabParts(e.repo)

  return [
    'api',
    '--hostname',
    glabHostname(host),
    '-X',
    'POST',
    `projects/${encodeURIComponent(path)}/pipelines/${e.run}/retry`,
  ]
}

/** The label of the button that opens a PR's page: "Open PR", or "Open merge request" on GitLab. */
export function openPrLabel(ref: string): string {
  return `Open ${prNoun(ref)}`
}

/** A PR press that hands off a fix. */
type PrFixPress = { action: 'pr-conflicts'; ref: string } | { action: 'check-fix'; ref: string; check: string }

/**
 * A PR press that reads the PR from GitHub first: a fix press, Re-run and Ask again. The saved view can predate a push,
 * a re-run someone started on GitHub, or a review.
 */
export type PrReadFirstPress =
  PrFixPress | { action: 'check-rerun'; ref: string; check: string } | { action: 'pr-ask-review'; ref: string }

/** The labels of the buttons that hand a PR's fix to the agent. */
export const PR_FIX_LABELS: Record<PrFixPress['action'], string> = {
  'pr-conflicts': 'Resolve conflicts',
  'check-fix': 'Fix',
}

/** A hand-off press that reads the PR first only while the saved view predates the reply to its earlier press. */
export type PrStaleReadPress =
  { action: 'pr-address-all' | 'pr-merge'; ref: string } | { action: 'thread-address'; ref: string; thread: string }

/** The labels of the buttons whose press reads the PR first, always or while its view predates the reply. */
export const PR_READ_FIRST_LABELS: Record<PrReadFirstPress['action'] | PrStaleReadPress['action'], string> = {
  ...PR_FIX_LABELS,
  'check-rerun': RERUN_LABEL,
  'pr-ask-review': 'Ask again',
  'pr-address-all': 'Address all',
  'pr-merge': 'Merge',
  'thread-address': 'Address',
}

/**
 * What a PR's button on the Status page reads while its press is out: "Fixing…", or "Queued: Fix" while the message waits
 * for the agent. `f` is the press's status, or null before the host has recorded it.
 */
export function pressOutLabel(action: PrPress['action'], label: string, f: Feedback | null = null): string {
  if (f?.is === 'queued') return f.label

  return action === 'check-rerun' ? 'Starting a re-run…' : (WORKING_LABELS[action] ?? label)
}

export function isPrStaleReadPress(p: PrPress): p is PrStaleReadPress {
  return p.action === 'pr-address-all' || p.action === 'pr-merge' || p.action === 'thread-address'
}

export function isPrReadFirstPress(p: PrPress): p is PrReadFirstPress {
  return (
    p.action === 'pr-conflicts' ||
    p.action === 'check-fix' ||
    p.action === 'check-rerun' ||
    p.action === 'pr-ask-review'
  )
}

/** The refresh a press runs before it applies, so its row reads "Refreshing PR #12…". */
export function readFirstEffect(pr: { ref: string; number?: number }): Effect {
  return { kind: 'refresh-prs', name: prName(pr.ref, pr.number) }
}

/**
 * The open or refresh a PR press runs first: Refresh PRs' `PR_REFRESH`, a Local press's open, or `readFirstEffect`
 * for a press that reads the PR first. Null for a press that only sends or marks, or whose row is gone. `pr` is null
 * for a press of the tab's own lines, which belongs to no PR.
 */
export function prPressEffect(pr: PrView | null, p: PrPress): Effect | null {
  if (p.action === 'pr-refresh') return PR_REFRESH
  if (!pr) return null
  if (isPrReadFirstPress(p)) return readFirstEffect(pr)
  switch (p.action) {
    case 'thread-open': {
      const t = pr.threads.find(x => x.id === p.thread)
      return t ? commentEffect(pr, t) : null
    }
    case 'pr-open':
      return prPageEffect(pr)
    case 'log': {
      const check = pr.checks.find(c => checkKey(c) === p.check)
      return check ? logEffect(pr, check) : null
    }
    default:
      return null
  }
}

function prRowId(p: PrPress): string {
  if (p.action === 'pr-rank-again') return RANK_AGAIN_ID
  if (p.action === 'pr-refresh') return PR_REFRESH_ID
  if (p.action === 'pr-clear-finished') return CLEAR_FINISHED_ID
  if ('check' in p) return checkRowId(p.ref, p.check)
  if ('thread' in p) return threadRowId(p.ref, p.thread)

  return prMarkId(p.ref)
}

export function pressRowId(p: RowPress | PrPress): string {
  return isPrPress(p) ? prRowId(p) : p.id
}

export function prRetryOf(
  last: LastAction | undefined,
  ref: string,
  thread: string | null,
  check: string | null = null,
): { press: PrPress; kind: PressKind } | null {
  if (last?.delivery?.state !== 'failed') return null
  const a = last.action
  if (check !== null) return a === 'check-fix' ? { press: { action: a, ref, check }, kind: last.kind } : null
  if (thread !== null && (a === 'thread-address' || a === 'thread-draft' || a === 'thread-discuss'))
    return { press: { action: a, ref, thread }, kind: last.kind }
  if (thread === null && (a === 'pr-conflicts' || a === 'pr-address-all' || a === 'pr-merge'))
    return { press: { action: a, ref }, kind: last.kind }

  return null
}

/**
 * A plan lists its buttons in the order every look shows them. A follow-up is drawn after the row's other buttons, as Discuss is.
 */
export type PrAction = {
  press: PrPress
  label: string
  kind: PressKind
  emphasis: ActionEmphasis
  icon?: 'retry' | 'open'
  hotkey?: string
  isFollowUp?: boolean
  /** A failed send's Try again, which repeats its button's press. */
  isRetry?: boolean
  /** Its press is out, so it draws dim and ignores another press until the press settles. */
  isOut: boolean
}

export type PlannedPrAction = Omit<PrAction, 'isOut'>

/**
 * A row's last press, the actions of it that are still out, which read "… again" only once they settle, and the actions
 * that draw out, which `outAction` narrows. An open leaves the message under it in place, so both can be out. Any
 * other press takes the place of the one before it, which then counts as out no more.
 */
export type LastPress = { last: LastAction | undefined; pressing: readonly string[]; out: readonly string[] }

/**
 * Whether the PR view predates the end of the turn that followed a hand-off press: no fetch has read the PR since the
 * agent worked on it. A PR view saved before the inbox kept `fetchedAt` has no time to compare, so it counts as read.
 */
export function isViewBeforeReply(last: LastAction | undefined, fetchedAt: number | undefined): boolean {
  return last?.repliedAt !== undefined && fetchedAt !== undefined && fetchedAt <= last.repliedAt
}

/**
 * A hand-off press whose turn ended, whose PR no fetch has read since: the PR may still show the problem the agent
 * fixed. Its button stays out, without "again", until that fetch, or until `PR_READ_WAIT_MS` after the turn ended,
 * since a host with no PRs tab open fetches none.
 */
function isAwaitingFreshRead(last: LastAction | undefined, fetchedAt: number | undefined, now: number): boolean {
  return isViewBeforeReply(last, fetchedAt) && now - last!.repliedAt! < PR_READ_WAIT_MS
}

/** `fetchedAt` is when a fetch last read the PR the row belongs to. */
export function lastPressOf(presses: PressState, rowId: string, fetchedAt?: number): LastPress {
  const last = presses.lastActions[rowId]
  const feedback = sentFeedback(rowId, last, presses)
  const pressing = pressOutAction(last, feedback)
  const isChecking = last?.kind === 'handoff' && pressing === null && isAwaitingFreshRead(last, fetchedAt, presses.now)
  const running = last?.result?.state === 'pending' ? last.result.action : undefined
  const beside = (action: string | null) => [action, running].filter(a => a !== null && a !== undefined)

  return {
    last,
    pressing: beside(isChecking ? last.action : pressing),
    out: beside(isChecking ? last.action : outAction(last, feedback)),
  }
}

/** Where the message of a row's last press stands, whatever an open or a re-run on the row shows over it. */
export function sentFeedback(
  rowId: string,
  last: LastAction | undefined,
  { turns, now }: Pick<PressState, 'turns' | 'now'>,
): Feedback | null {
  return pressFeedbackIn(rowId, { is: 'open' }, last && { ...last, result: undefined }, turns, now)
}

const AGAIN = ' again'

export function again(row: LastPress, action: PrActionId, label: string): string {
  return isAgain(row.last, action, row.pressing.includes(action)) ? `${label}${AGAIN}` : label
}

export function withOut(row: LastPress, actions: PlannedPrAction[]): PrAction[] {
  return actions.map(a => ({ ...a, isOut: row.out.includes(a.press.action) }))
}

/**
 * A PR row's buttons in the order every look shows them. A look `outside` the session draws `sessionKey` before them,
 * as `sessionKeyOf` gives it for the row's refused message, and drops Try again while it would be refused again.
 */
export type PrPlan = { actions: PrAction[]; sessionKey: SessionKey | null }

export function prPlan(row: LastPress, actions: PrAction[], outside: OutsideSession | null): PrPlan {
  const delivery = row.last?.delivery
  const reason = delivery?.state === 'failed' ? delivery.reason : null
  const shown = isRetryRefused(reason, outside) ? actions.filter(a => a.isRetry !== true) : actions

  return { actions: shown, sessionKey: sessionKeyOf(reason, outside) }
}

export function retryAction(retry: { press: PrPress; kind: PressKind } | null): PlannedPrAction[] {
  return retry
    ? [{ press: retry.press, label: 'Try again', kind: retry.kind, emphasis: 'normal', icon: 'retry', isRetry: true }]
    : []
}
