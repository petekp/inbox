import type { SessionStatus } from '../../types'

/** The subjects and milestones that each ask or PR holds up, by its id or ref. */
export type WorkLinks = Record<string, string[]>

/** An ask's or a PR's links with `id` added after the others, once. */
export const linksWith = (ids: readonly string[], id: string): string[] => (ids.includes(id) ? [...ids] : [...ids, id])

/** `ids` with `from` replaced by `into`, or taken out when `into` is null. */
const movedLinks = (ids: string[], from: string, into: string | null): string[] =>
  ids.includes(from) ? (into === null ? ids : linksWith(ids, into)).filter(id => id !== from) : ids

/** `links` with each one's work changed by `change`. One left with no work goes. */
function changedLinks(links: Readonly<WorkLinks>, change: (ids: string[]) => string[]): WorkLinks {
  const changed = Object.entries(links).map(([key, ids]): [string, string[]] => [key, change(ids)])

  return Object.fromEntries(changed.filter(([, ids]) => ids.length > 0))
}

/** The Status's links from asks and from PRs, each one's work changed by `change`. */
export const withWorkLinks = (
  o: Pick<SessionStatus, 'askSubjects' | 'prSubjects'>,
  change: (ids: string[]) => string[],
): Pick<SessionStatus, 'askSubjects' | 'prSubjects'> => ({
  askSubjects: changedLinks(o.askSubjects, change),
  prSubjects: changedLinks(o.prSubjects, change),
})

/** The Status's links once the subject or milestone `from` moved into `into`, or went when `into` is null. */
export const withWorkMoved = (
  o: Pick<SessionStatus, 'askSubjects' | 'prSubjects'>,
  from: string,
  into: string | null,
): Pick<SessionStatus, 'askSubjects' | 'prSubjects'> => withWorkLinks(o, ids => movedLinks(ids, from, into))

/** The links of the asks in `open`. */
export const linksOfOpen = (links: Readonly<WorkLinks>, open: ReadonlySet<string>): WorkLinks =>
  Object.fromEntries(Object.entries(links).filter(([key]) => open.has(key)))

/** `links` without those of the PRs in `ended`. */
export const linksWithout = (links: Readonly<WorkLinks>, ended: ReadonlySet<string>): WorkLinks =>
  Object.fromEntries(Object.entries(links).filter(([key]) => !ended.has(key)))

/** Saved links with anything wrongly shaped, and each id in `gone`, left out. An earlier build kept one id for an ask. */
export function savedWorkLinks(saved: unknown, gone: ReadonlySet<string> = new Set()): WorkLinks {
  const links = typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? Object.entries(saved) : []
  const lists = links.map(([key, to]): [string, unknown[]] => [key, [to].flat()])
  const kept = lists.map(([key, ids]): [string, string[]] => [
    key,
    ids.filter((id): id is string => typeof id === 'string' && !gone.has(id)),
  ])

  return Object.fromEntries(kept.filter(([, ids]) => ids.length > 0))
}
