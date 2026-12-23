import type { Session, SessionStatus } from '../../types'
import { splitLinked } from './pr-fetch'
import { namedPrs } from './pr-refs'
import { clipWords, NL } from './status-limits'

/** A PR the Status call may say work waits on. The title is null until a fetch has read the PR. */
export type StatusPr = { ref: string; title: string | null }

/**
 * The session's PRs as a Status answer applies: those in `open`, which a LINK line may name, and in `ended` the refs
 * of the linked ones that merged or closed, whose links go.
 */
export type StatusPrs = { open: readonly StatusPr[]; ended: ReadonlySet<string> }

export const NO_PRS: StatusPrs = { open: [], ended: new Set() }

/** The open PRs a fetch has read. Only these hold a milestone open, since the page draws no line for an unread PR. */
export const holdingPrRefs = (prs: StatusPrs): ReadonlySet<string> =>
  new Set(prs.open.flatMap(pr => (pr.title === null ? [] : [pr.ref])))

/** The most words of a PR's title the Status call reads. */
const TITLE_READ_WORDS = 20

/** The session's PRs that no fetch has found merged or closed: those on the PRs tab and the current branch's. */
export function openStatusPrs(s: Pick<Session, 'ledger' | 'prViews'>): StatusPr[] {
  const { branchRef, views } = s.prViews
  const { tracked } = splitLinked(s.prViews, s.ledger)
  const refs = branchRef === null || tracked.includes(branchRef) ? tracked : [...tracked, branchRef]

  return refs.flatMap(ref => {
    const view = views[ref]
    return view !== undefined && view.state !== 'OPEN' ? [] : [{ ref, title: view?.title ?? null }]
  })
}

/** The ref of the PR in `prs` that a LINK line's ref names, in full or by its number, as `prs` spells it. Null for none. */
export function linkedPrRef(ref: string, prs: readonly StatusPr[]): string | null {
  const refs = prs.map(pr => pr.ref)
  const [named] = namedPrs(ref, refs, null)

  return refs.find(known => known.toLowerCase() === named?.toLowerCase()) ?? null
}

/** The open PRs as the Status call reads them, each with the subjects and milestones that wait on it. */
export function prsText(o: SessionStatus | null, prs: readonly StatusPr[]): string {
  return prs
    .map(({ ref, title }) => {
      const read = title === null ? '-' : clipWords(title.replaceAll('|', '/'), TITLE_READ_WORDS)
      return `${ref} | ${read} | ${o?.prSubjects[ref]?.join(', ') || '-'}`
    })
    .join(NL)
}

/** The refs of the PRs that the subject or milestone `id` waits on, in the order the Status call linked them. */
export const prsHolding = (o: SessionStatus | null, id: string): string[] =>
  Object.entries(o?.prSubjects ?? {}).flatMap(([ref, ids]) => (ids.includes(id) ? [ref] : []))
