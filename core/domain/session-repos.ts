// Which PRs are this session's work, by the repositories it works in, so a PR an agent only mentions stays off the tab.

import type { Ledger, Place, Session } from '../../types'
import { withoutOtherAgents } from './conversation'
import { splitRef } from './forge'
import { pathOfRepo, remotePathOf } from './gh'
import { linkedPrs, sessionPrs } from './pr-fetch'
import { qualifiedPrs } from './pr-refs'

export type RepoSession = Pick<Session, 'ledger' | 'prViews' | 'place'>

/** The most PRs of other repositories a session remembers, and the most PRs the person named. */
const MAX_REMEMBERED_PRS = 50

/** A `git push` in one command of a line, whose own lines a backslash can join. */
const GIT_PUSH = /\bgit\b(?:\\\n|[^\n;|&])*\bpush\b/

/** The line `git push` prints before its results, as in "To github.com:owner/name.git". */
const PUSHED_TO = /^To (\S+)$/gm

/** The path of a PR's repository, as `pathOfRepo` gives it. */
export const pathOfRef = (ref: string) => pathOfRepo(splitRef(ref).repo)

/** The paths of the repositories a finished `git push` pushed to. */
export function pushedPaths(command: string, output: string): string[] {
  if (!GIT_PUSH.test(command)) return []

  return [...output.matchAll(PUSHED_TO)].flatMap(m => remotePathOf(m[1] ?? '') ?? [])
}

/** Records repository paths the session works in beside its folder's. */
export function withWorkPaths(ledger: Ledger, paths: string[]): Ledger {
  const known = ledger.workPaths ?? []
  const fresh = [...new Set(paths)].filter(path => !known.includes(path))

  return fresh.length === 0 ? ledger : { ...ledger, workPaths: [...known, ...fresh] }
}

/** The session once it is known to work in the repositories of `paths` too. */
export function withWorkIn<S extends Pick<Session, 'ledger'>>(s: S, paths: string[]): S {
  const ledger = withWorkPaths(s.ledger, paths)

  return ledger === s.ledger ? s : { ...s, ledger }
}

/** The paths of the repositories a place's remotes name. */
const pathsOfPlace = (place: Place | null): string[] => [
  ...(place?.repo ? [pathOfRepo(place.repo)] : []),
  ...(place?.remotePaths ?? []),
]

/** Records the repositories of the folder the session leaves for `next`, whose PRs stay its own. */
export function withPlaceLeft(ledger: Ledger, left: Place | null, next: Place | null): Ledger {
  const kept = pathsOfPlace(next)

  return withWorkPaths(
    ledger,
    pathsOfPlace(left).filter(path => !kept.includes(path)),
  )
}

/** Records the repository of the branch's PR, whose other PRs stay the session's own on another branch. */
export function withBranchPrRepo(ledger: Ledger, place: Place | null, branchRef: string | null): Ledger {
  const isNew = branchRef !== null && !pathsOfPlace(place).includes(pathOfRef(branchRef))

  return isNew ? withWorkPaths(ledger, [pathOfRef(branchRef)]) : ledger
}

/**
 * Whether a PR is in a repository this session works in: one its folder's remotes name, its branch PR's, one it made a
 * PR in, or one of `workPaths`. Null when no repository is known, as in a folder with none, so nothing tells its PRs
 * apart.
 */
export function workRepoTest({ ledger, prViews, place }: RepoSession): ((ref: string) => boolean) | null {
  const paths = new Set([
    ...pathsOfPlace(place),
    ...(prViews.branchRef ? [pathOfRef(prViews.branchRef)] : []),
    ...(ledger.madePrs ?? []).map(pathOfRef),
    ...(ledger.workPaths ?? []),
  ])
  const isPlaceUnread = place === null

  return isPlaceUnread || paths.size === 0 ? null : ref => paths.has(pathOfRef(ref))
}

/**
 * Whether a PR is the session's own work: in a repository `workRepoTest` names, or named by the person. Every PR is
 * when no repository is known.
 */
export function ownPrTest(s: RepoSession): (ref: string) => boolean {
  const isInWorkRepo = workRepoTest(s)
  const byPerson = new Set((s.ledger.personPrs ?? []).map(ref => ref.toLowerCase()))

  return ref => isInWorkRepo === null || isInWorkRepo(ref) || byPerson.has(ref.toLowerCase())
}

/** The ledger with the session's own PRs as the newest linked, so the tab's limit leaves out the others first. */
export function withOwnPrsNewest(s: RepoSession): Ledger {
  const { ledger } = s
  const isOwn = ownPrTest(s)
  const prs = [...ledger.prs.filter(ref => !isOwn(ref)), ...ledger.prs.filter(isOwn)]

  return prs.every((ref, n) => ref === ledger.prs[n]) ? ledger : { ...ledger, prs }
}

/**
 * The PRs a person's message `text` names, leaving out what another agent wrote in it. A bare "#12" names none, since
 * the session's own repository can have that number too.
 */
export function prsPersonNamed(s: RepoSession, text: string): string[] {
  const { tracked, repo } = sessionPrs(s)

  return qualifiedPrs(
    withoutOtherAgents(text),
    tracked.map(t => t.ref),
    repo,
  )
}

/** Records PRs the person named, which a reply then links whatever repository they are in. */
export function withPersonPrs(ledger: Ledger, refs: string[]): Ledger {
  const known = ledger.personPrs ?? []
  const fresh = refs.filter(ref => !known.includes(ref))

  return fresh.length === 0 ? ledger : { ...ledger, personPrs: [...known, ...fresh].slice(-MAX_REMEMBERED_PRS) }
}

/**
 * The ledger once a reply linked `links`. A PR the session works on goes on the PRs tab: one already on it, or one
 * `ownPrTest` names. The rest go in `otherPrs`, and one there moves to the tab at the end of the first turn that finds
 * it is the session's work.
 */
export function withReplyLinks(s: RepoSession, links: string[]): Ledger {
  const { ledger } = s
  const isOwn = ownPrTest(s)
  const linked = [...(ledger.otherPrs ?? []).filter(ref => !links.includes(ref)), ...links]
  if (linked.length === 0) return ledger
  const isOnTab = (ref: string) => ledger.prs.includes(ref) || isOwn(ref)
  const others = linked.filter(ref => !isOnTab(ref)).slice(-MAX_REMEMBERED_PRS)
  const hasOthers = ledger.otherPrs !== undefined || others.length > 0

  return { ...ledger, prs: linkedPrs(ledger.prs, linked.filter(isOnTab)), ...(hasOthers ? { otherPrs: others } : {}) }
}
