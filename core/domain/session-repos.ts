// Which PRs are this session's work, by the repositories it works in, so a PR an agent only mentions stays off the tab.

import type { Ledger, Session } from '../../types'
import { forgeOfRepo, gitlabParts, splitRef } from './forge'
import { remotePathOf } from './gh'
import { linkedPrs, sessionPrs } from './pr-fetch'
import { namedPrs, proseOf } from './pr-refs'

type RepoSession = Pick<Session, 'ledger' | 'prViews' | 'place'>

/** The most PRs of other repositories a session remembers, and the most PRs the person named. */
const MAX_REMEMBERED_PRS = 50

const GIT_PUSH = /\bgit\b[^\n;|&]*\bpush\b/

/** The line `git push` prints before its results, as in "To github.com:owner/name.git". */
const PUSHED_TO = /^To (\S+)$/gm

/**
 * A repository's path without its host, lower case. A push names a host as the person's SSH config does, which can
 * differ from the one in the PR's link.
 */
const pathOf = (repo: string) => (forgeOfRepo(repo) === 'gitlab' ? gitlabParts(repo).path : repo).toLowerCase()

/** The path of a PR's repository, as `pathOf` gives it. */
export const pathOfRef = (ref: string) => pathOf(splitRef(ref).repo)

/** The paths of the repositories a finished `git push` pushed to. */
export function pushedPaths(command: string, output: string): string[] {
  if (!GIT_PUSH.test(command)) return []

  return [...output.matchAll(PUSHED_TO)].flatMap(m => remotePathOf(m[1] ?? '')?.toLowerCase() ?? [])
}

/** Records repository paths the session works in beside its folder's. */
export function withWorkPaths(ledger: Ledger, paths: string[]): Ledger {
  const known = ledger.workPaths ?? []
  const fresh = [...new Set(paths)].filter(path => !known.includes(path))

  return fresh.length === 0 ? ledger : { ...ledger, workPaths: [...known, ...fresh] }
}

/** Records the repository of the folder the session leaves, whose PRs stay its own. */
export function withRepoLeft(ledger: Ledger, repo: string | null | undefined): Ledger {
  return repo ? withWorkPaths(ledger, [pathOf(repo)]) : ledger
}

/**
 * Whether a PR is in a repository this session works in: its folder's, its branch PR's, one it made a PR in, or one it
 * pushed to or moved from. Null when no repository is known, as in a folder with none, so nothing tells its PRs apart.
 */
export function workRepoTest({ ledger, prViews, place }: RepoSession): ((ref: string) => boolean) | null {
  const paths = new Set([
    ...(place?.repo ? [pathOf(place.repo)] : []),
    ...(prViews.branchRef ? [pathOfRef(prViews.branchRef)] : []),
    ...(ledger.madePrs ?? []).map(pathOfRef),
    ...(ledger.workPaths ?? []),
  ])
  const isPlaceUnread = place === null

  return isPlaceUnread || paths.size === 0 ? null : ref => paths.has(pathOfRef(ref))
}

/** The PRs `text` names outside its code and quoted lines, among `links` and the PRs the session knows. */
function namedIn(s: RepoSession, text: string, links: string[]): string[] {
  const { tracked, repo } = sessionPrs(s)

  return namedPrs(proseOf(text), [...new Set([...tracked.map(t => t.ref), ...links])], repo)
}

/** Records the PRs the person's message names, which a reply then links whatever repository they are in. */
export function withPersonPrs<S extends RepoSession>(s: S, message: string): S {
  const known = s.ledger.personPrs ?? []
  const fresh = namedIn(s, message, []).filter(ref => !known.includes(ref))
  if (fresh.length === 0) return s

  return { ...s, ledger: { ...s.ledger, personPrs: [...known, ...fresh].slice(-MAX_REMEMBERED_PRS) } }
}

/**
 * The ledger once a reply linked `links`. A PR the session works on goes on the PRs tab: one already on it, one in a
 * repository `workRepoTest` names, or one the person named. The rest go in `otherPrs`, and one there moves to the tab
 * at the end of the first turn that finds it is the session's work. `message` is what the person sent this turn, whose
 * bare "#12" can name a PR the reply links.
 */
export function withReplyLinks(s: RepoSession, links: string[], message: string | null): Ledger {
  const { ledger } = s
  const isInWorkRepo = workRepoTest(s)
  const linked = [...ledger.otherPrs.filter(ref => !links.includes(ref)), ...links]
  if (linked.length === 0) return ledger
  const named = [...(ledger.personPrs ?? []), ...(message === null ? [] : namedIn(s, message, links))]
  const byPerson = new Set(named.map(ref => ref.toLowerCase()))
  const isOwn = (ref: string) =>
    isInWorkRepo === null || ledger.prs.includes(ref) || isInWorkRepo(ref) || byPerson.has(ref.toLowerCase())

  return {
    ...ledger,
    prs: linkedPrs(ledger.prs, linked.filter(isOwn)),
    otherPrs: linked.filter(ref => !isOwn(ref)).slice(-MAX_REMEMBERED_PRS),
  }
}
