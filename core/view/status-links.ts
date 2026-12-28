import type { Finding, PrView, Subject } from '../../types'
import { prNoun, prNumberText } from '../domain/forge'
import { namedPrs } from '../domain/pr-refs'
import { stems } from '../domain/status-limits'
import { FINDING_GROUPS } from './help'
import type { ReviewWait } from './review-wait'
import type { StatusBranch, StatusStall } from './status-page'

/**
 * `summary` is where the PR stands, as `prSummary` gives it, and `review` its wait for a review it was asked for.
 * `isOnTab` says whether the PRs tab draws its block, so a button can open it.
 */
type LinkedPr = Pick<PrView, 'ref' | 'number' | 'title' | 'isDraft'> & {
  id: string
  summary: string | null
  review: ReviewWait | null
  isOnTab: boolean
}

/** The rows on the other tabs that Status work can name. */
export type LinkTargets = {
  /** The PRs the PRs tab draws open, each with the id its block takes there. */
  prs: readonly LinkedPr[]
  /** The PRs the Status links to work that merged or closed since the last Status call, each with that as its `summary`. */
  endedPrs: readonly LinkedPr[]
  /** Every PR the session tracks, so a bare number two of them share names neither. */
  knownPrs: string[]
  /** The findings the Finds tab still lists. */
  findings: readonly Finding[]
  /** The repository a bare PR number means when no tracked PR has it. */
  repo: string | null
}

export const NO_LINK_TARGETS: LinkTargets = { prs: [], endedPrs: [], knownPrs: [], findings: [], repo: null }

/** The row a link opens: its tab and the id its cursor takes. */
type StatusLinkTarget = { tab: 'prs' | 'findings'; id: string }

/**
 * A PR that open work waits on or names, or a finding it names, hung under that subject or milestone with a button that
 * opens it. It follows the work's ask row and sits before its children. A fold on the work hides it. `mark` is empty for
 * a PR. `branch` is its place in a subject's tree, as a child's, and null under a milestone.
 */
export type StatusLinkRow = {
  kind: 'link'
  id: string
  depth: number
  mark: string
  tone: 'issue' | 'opportunity' | null
  text: string
  /** Where a PR stands, drawn after its title, as "Waiting: needs approval". Null for a finding, and for a PR not read yet. */
  state: StatusStall | null
  to: StatusLinkTarget
  /** Its button's label, as "View PR", or "View merge request" on GitLab. Null for a PR the PRs tab no longer draws. */
  viewLabel: string | null
  /** Set while the PR waits for a review it was asked for, with Ask again once that is due. A view from an older server has none. */
  review?: Pick<ReviewWait, 'askAgain'>
  branch: StatusBranch | null
}

export type StatusLink = Pick<StatusLinkRow, 'mark' | 'tone' | 'text' | 'state' | 'to' | 'viewLabel' | 'review'>

/** The most links drawn under one subject or milestone. */
const LINK_ROWS = 2

/** The fewest key words that match a name to a finding's title, since one shared word is too weak a match. */
const MIN_SHARED_WORDS = 2

/**
 * Whether a subject's or milestone's name and a finding's title name the same problem: the key words of the shorter run
 * together, in order, in the longer, and are at least half of its key words.
 */
function namesFinding(name: string, title: string): boolean {
  const [a, b] = [[...stems(name)], [...stems(title)]]
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  const isRunIn = long.some((_, at) => short.every((word, n) => long[at + n] === word))

  return short.length >= MIN_SHARED_WORDS && short.length * 2 >= long.length && isRunIn
}

/** A number that counts something other than PRs, as in "Option #1" or "Phase #2". */
const COUNTED_NUMBER = /\b(?:options?|phases?|steps?|parts?|stages?|rounds?|attempts?|choices?|items?)\s+[#!]\d+/gi

/**
 * The PRs that `work` waits on, in `waitsOn`, then the open ones its name or text names, then the findings its name is
 * like. A PR in `waitsOn` that merged or closed keeps its line, which says so, until a Status call has read it.
 */
export function linksOf(
  work: { name: string; text: string },
  targets: LinkTargets,
  waitsOn: readonly string[] = [],
): StatusLink[] {
  const text = `${work.name} ${work.text}`.replace(COUNTED_NUMBER, ' ')
  const named = namedPrs(text, targets.knownPrs, targets.repo)
  const prsFor = (refs: readonly string[], among: readonly LinkedPr[]) =>
    refs.flatMap(ref => among.filter(pr => pr.ref.toLowerCase() === ref.toLowerCase()))
  const linked = new Set([...prsFor(waitsOn, [...targets.prs, ...targets.endedPrs]), ...prsFor(named, targets.prs)])
  const prs = [...linked].map((pr): StatusLink => ({
    mark: '',
    tone: null,
    text: `${prNumberText(pr.ref, pr.number)} ${pr.title}`.trimEnd(),
    state: pr.review?.state ?? (pr.summary === null ? null : { text: pr.summary, tone: 'muted' }),
    to: { tab: 'prs', id: pr.id },
    viewLabel: pr.isOnTab ? `View ${prNoun(pr.ref)}` : null,
    ...(pr.review ? { review: { askAgain: pr.review.askAgain } } : {}),
  }))
  const findings = targets.findings
    .filter(f => namesFinding(work.name, f.title))
    .map((f): StatusLink => {
      const { mark, tone } = FINDING_GROUPS[f.kind]

      return { mark, tone, text: f.title, state: null, to: { tab: 'findings', id: f.id }, viewLabel: 'View finding' }
    })

  return [...prs, ...findings].slice(0, LINK_ROWS)
}

/**
 * The links under open subject `x`. A draft PR in `waitsOn` counts only while `x` waits, on someone else or on an open
 * ask, since a draft beside work still under way holds nothing up. A draft that `x` names keeps its line.
 */
export function subjectLinksOf(
  x: Subject,
  isHeld: boolean,
  targets: LinkTargets,
  waitsOn: readonly string[],
): StatusLink[] {
  const isWaiting = x.status === 'waits-on-other' || isHeld
  const drafts = new Set(targets.prs.filter(pr => pr.isDraft).map(pr => pr.ref.toLowerCase()))
  const holding = isWaiting ? waitsOn : waitsOn.filter(ref => !drafts.has(ref.toLowerCase()))

  return linksOf(x, targets, holding)
}

/** The id of the row that links to `toId` under the row `parentId`. */
export const linkRowId = (parentId: string, toId: string) => `${parentId}-${toId}`

/** The link rows under the row `parentId`. `lastBranch` is the last one's branch, and null when none takes a branch. */
export const linkRows = (
  parentId: string,
  links: readonly StatusLink[],
  depth: number,
  lastBranch: StatusBranch | null,
): StatusLinkRow[] =>
  links.map((link, n) => ({
    kind: 'link',
    id: linkRowId(parentId, link.to.id),
    depth,
    ...link,
    branch: lastBranch !== null && n < links.length - 1 ? 'mid' : lastBranch,
  }))
