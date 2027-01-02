// What a pull request needs from the person, as keys a saved row and a Dismiss can hold, and whether something else the
// person sees asks for it already.

import type { Closed, Item, PrCheck, PrThread, PrView, SessionStatus } from '../../types'
import { failingChecks } from './pr-checks'
import { namedPrs } from './pr-refs'
import { checkKey, readiness, threadsOnYou } from './prs'
import type { IsThreadSent } from './prs'

/** A pull request's row in Asks, as a session's summary carries it. Only a merge order's has several `refs`. */
export type SummaryPrAsk = {
  refs: readonly string[]
  /** Its page. Absent for a merge order. */
  url?: string
  /** What hands the row to the agent, in the order its own session draws them. */
  moves: readonly SummaryPrMove[]
  /** The head commit that a merge from this row names. Absent for a merge order, whose `rowVersion` covers its commits. */
  headSha?: string
}

export type SummaryPrMove = {
  press: { action: WholePrAction; ref: string }
  label: string
  emphasis: 'primary' | 'normal' | 'quiet'
  hotkey: string | null
  /** Its press is out. */
  isOut?: true
}

/** The presses that hand the agent a whole pull request, or the merges of its order. */
export type WholePrAction =
  'pr-conflicts' | 'pr-address-all' | 'pr-fix-all' | 'pr-merge' | 'pr-merge-order' | 'pr-merge-first'

/** How long a pull request is ready to merge before its row asks for the merge. */
export const MERGE_ASKED_AFTER_MS = 24 * 60 * 60_000

export const CONFLICT_NEED = 'conflict'
const CHECK_NEED = 'check:'
const COMMENT_NEED = 'comment:'

/** A comment thread's key. A later reply in the thread makes a new one. */
export const commentNeed = (t: PrThread): string => `${COMMENT_NEED}${t.id}@${(t.reply ?? t).at ?? 0}`

export const checkNeed = (c: PrCheck): string => `${CHECK_NEED}${checkKey(c)}`

/** What the agent can take over on `pr`: a conflict, each failed check, and each comment that waits and was not sent. */
export function workNeeds(pr: PrView, isSent: IsThreadSent): string[] {
  return [
    ...(pr.mergeable === 'CONFLICTING' ? [CONFLICT_NEED] : []),
    ...failingChecks(pr).map(checkNeed),
    ...threadsOnYou(pr, isSent).map(commentNeed),
  ]
}

/** The comment threads that `needs` name, each with the time of its newest comment. */
export const commentsOfNeeds = (needs: readonly string[]): { id: string; at: number }[] =>
  needs
    .filter(need => need.startsWith(COMMENT_NEED))
    .map(need => {
      const end = need.lastIndexOf('@')

      return { id: need.slice(COMMENT_NEED.length, end), at: Number(need.slice(end + 1)) }
    })

/** Whether `needs` name a conflict that GitHub works out again now, as it does each time the base of `pr` moves. */
export const isConflictUnread = (pr: PrView, needs: readonly string[]): boolean =>
  pr.mergeable === 'UNKNOWN' && needs.includes(CONFLICT_NEED)

/** How many of `needs` are of each kind. */
export function needCounts(needs: readonly string[]): { conflicts: number; checks: number; comments: number } {
  const count = (kind: string) => needs.filter(need => need.startsWith(kind)).length

  return { conflicts: count(CONFLICT_NEED), checks: count(CHECK_NEED), comments: count(COMMENT_NEED) }
}

export const mergeNeed = ({ ref, headSha = '' }: Pick<PrView, 'ref' | 'headSha'>): string => `merge:${ref}@${headSha}`

/** Whether `need` is the yes to merge `ref`, at any head commit. */
export const isMergeOf = (need: string, ref: string): boolean => need.startsWith(mergeNeed({ ref, headSha: '' }))

/** The yes to merge `refs` in that order, of which `first` is the next to merge. */
export const orderNeed = (refs: readonly string[], first: Pick<PrView, 'ref' | 'headSha'>): string =>
  `order:${refs.join(',')}:${first.ref}@${first.headSha ?? ''}`

/**
 * Whether `need` of `pr`, which the person dismissed, may still stand. A check that runs again, or a conflict GitHub is
 * still working out, may come back as it was, so it is not new to the person then.
 */
export function mayStillStand(pr: PrView, need: string): boolean {
  if (need === CONFLICT_NEED) return pr.mergeable !== 'MERGEABLE'
  if (need.startsWith(CHECK_NEED)) {
    const bucket = pr.checks.find(c => checkNeed(c) === need)?.bucket

    return bucket !== 'pass' && bucket !== 'skip'
  }
  if (need.startsWith(COMMENT_NEED)) return pr.threads.some(t => t.isWaiting && commentNeed(t) === need)

  return true
}

/**
 * Whether `pr` can merge now. GitHub works out a pull request's conflicts again each time its base moves, and says it
 * does not know until then, so that state does not count against it.
 */
export const isReadyToMerge = (pr: PrView, isSent?: IsThreadSent): boolean =>
  mergeReadiness(pr, isSent).status === 'ready'

/** What the inbox reads of `pr`, which is ready to merge, as the message that asks for the merge quotes it. */
export const readyText = (pr: PrView, isSent?: IsThreadSent): string => mergeReadiness(pr, isSent).text

const mergeReadiness = (pr: PrView, isSent?: IsThreadSent) =>
  readiness(pr.mergeable === 'UNKNOWN' ? { ...pr, mergeable: 'MERGEABLE' } : pr, isSent)

/** `pr` with the time since which it is ready to merge at its head commit, by its view `before` this read at `now`. */
export function withReadySince(pr: PrView, before: PrView | undefined, now: number): PrView {
  const { readySince: _before, ...rest } = pr
  if (!isReadyToMerge(pr)) return rest
  const isSameHead = before?.headSha === pr.headSha

  return { ...rest, readySince: (isSameHead ? before?.readySince : undefined) ?? now }
}

const textOf = (item: Item): string =>
  [
    item.label,
    item.ask,
    item.context,
    item.instructions,
    ...item.options,
    ...item.helps.map(h => (h.kind === 'link' ? h.url : h.kind === 'open' ? h.path : '')),
  ]
    .filter(Boolean)
    .join('\n')

const isNamedIn = (item: Item, ref: string, repo: string | null): boolean =>
  namedPrs(textOf(item), [ref], repo).some(named => named.toLowerCase() === ref.toLowerCase())

/** Whether `item` is about the pull request `ref`: its text names it, or it holds up a subject the pull request belongs to. */
export function isAboutPr(item: Item, ref: string, repo: string | null, status: SessionStatus | null): boolean {
  const heldUp = status?.askSubjects[item.id] ?? []
  const linked = status?.prSubjects[ref] ?? []
  const isSameWork = status?.subjects.some(s => heldUp.includes(s.id) && linked.includes(s.id)) === true

  return isSameWork || isNamedIn(item, ref, repo)
}

/** A question that offers one piece of work on one pull request, and asks nothing else. */
const OFFER =
  /^(?:should I|shall I|can I|do you want me to|want me to|would you like me to) (?:fix|address|resolve) (.+?) (?:on|in|of) (?:(?:PR|MR|pull request|merge request) )?(\S+)\?$/i

/** The needs of `pr` that `work` names, such as "the failing checks", "the lint check" or "the comments". */
function needsNamed(work: string, pr: PrView): string[] {
  const needs = workNeeds(pr, () => false)
  const checks = needs.filter(need => need.startsWith(CHECK_NEED))
  const comments = needs.filter(need => need.startsWith(COMMENT_NEED))
  const only = (some: string[]) => (some.length === 1 ? some : [])
  const words = work.toLowerCase().replace(/^(?:all )?(?:the )?/, '')
  if (/^(?:merge )?conflicts?$/.test(words)) return needs.filter(need => need === CONFLICT_NEED)
  if (/^(?:(?:failing|failed) )?checks$/.test(words)) return checks
  if (/^(?:(?:failing|failed) )?check$/.test(words)) return only(checks)
  if (/^(?:(?:open|review) )?comments$/.test(words)) return comments
  if (/^(?:(?:open|review) )?comment$/.test(words)) return only(comments)
  const isNamed = ({ name }: PrCheck) => words.replace(/^(?:failing|failed) /, '') === `${name.toLowerCase()} check`

  return failingChecks(pr).filter(isNamed).map(checkNeed)
}

/**
 * The work on `pr` that the question `item` offers to do. Empty for any question but a plain offer for that one pull
 * request, since a row the person dismisses costs less than a failed check they never see.
 */
export function needsOffered(item: Item, pr: PrView, repo: string | null): string[] {
  const [, work = '', named = ''] = OFFER.exec(item.ask.trim()) ?? []

  return namedPrs(named, [pr.ref], repo).includes(pr.ref) ? needsNamed(work, pr) : []
}

/** Whether the person answered or dismissed `closed`, a question about merging `ref`, since `since`. */
export function answersMerge({ how, item, at }: Closed, ref: string, since: number, repo: string | null): boolean {
  const isByPerson = how === 'answered' || how === 'dismissed'
  if (!isByPerson || item?.kind !== 'question' || at < since) return false

  return /\bmerg/i.test(textOf(item)) && isNamedIn(item, ref, repo)
}
