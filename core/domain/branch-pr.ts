import type { PrFetchFailure } from '../../types'
import type { Forge } from './forge'
import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from './gh'
import { branchMrRef } from './mr-fetch'
import type { GhRun } from './pr-fetch'
import { asksForSignIn, runFailureOf } from './pr-query'
import { prRefs } from './pr-refs'

/** What `gh pr view` prints when the branch has no PR: "no pull requests found for branch ...". */
const BRANCH_HAS_NO_PR = /no pull requests found/i

/** What `gh pr view` prints on a detached HEAD: "could not determine current branch: failed to run git: not on any branch". */
const NOT_ON_A_BRANCH = /not on any branch/i

/**
 * What `gh pr view` prints when the folder gives it no branch to look up, which is normal and no failure:
 * "failed to run git: fatal: not a git repository ..." outside a repository, "no git remotes found" in a repository
 * with no remote, as a new one has, and "none of the git remotes configured for this repository point to a known
 * GitHub host" in one whose remotes are not on GitHub.
 */
const NO_BRANCH_TO_LOOK_UP =
  /not a git repository|no git remotes found|none of the git remotes configured for this repository point to a known github host/i

/** What `gh pr view` prints in a repository whose remotes are on no GitHub host gh knows. */
const NO_GITHUB_REMOTE = /none of the git remotes configured for this repository point to a known github host/i

/**
 * How a fetch looks up the branch's PR: gh and glab, and `detachedRef`, the branch PR on a detached HEAD. That is the
 * last one found while a rebase or a bisect is in progress, so a stopped rebase does not drop it, and none otherwise.
 */
type BranchLookup = { gh: GhRun | null; glab: GhRun | null; detachedRef: () => Promise<string | null> }

/**
 * The ref of the branch's PR. Through glab when the folder's repository is on GitLab. Otherwise through gh, and then
 * through glab when gh is missing or finds no GitHub remote, unless the folder's repository is on GitHub.
 */
export async function branchRefOf(
  { gh, glab, detachedRef }: BranchLookup,
  placeForge: Forge | null | undefined,
  known: string | null,
  at: number,
  onFailure: (f: PrFetchFailure) => void,
): Promise<string | null> {
  if (placeForge === 'gitlab') return glab ? branchMrRef(glab, known, at, onFailure, detachedRef) : known
  const looked = gh ? await branchPrRef(gh, known, at, onFailure, detachedRef) : null
  const isGitlabNext = glab !== null && placeForge !== 'github' && (looked === null || looked.triesGlab)

  return isGitlabNext ? branchMrRef(glab, known, at, onFailure, detachedRef) : looked ? looked.ref : known
}

/**
 * The ref of the branch's PR, from gh. `known` is the branch's PR as of the last fetch: it stays the branch's PR when
 * the lookup fails for any reason but `BRANCH_HAS_NO_PR` or a detached HEAD, which `detachedRef` answers. `onFailure`
 * hears why, except when the folder has no branch to look up, which is no failure. `triesGlab` says glab may find it
 * instead: the folder's remotes are on no GitHub host, or gh did not start.
 */
async function branchPrRef(
  gh: GhRun,
  known: string | null,
  at: number,
  onFailure: (f: PrFetchFailure) => void,
  detachedRef: () => Promise<string | null>,
): Promise<{ ref: string | null; triesGlab: boolean }> {
  const r = await gh(['pr', 'view', '--json', 'url'])
  if (r.exitCode === 0) return { ref: urlRef(r.stdout) ?? known, triesGlab: false }
  if (r.exitCode === UNSTARTABLE_CODE) return { ref: known, triesGlab: true }
  if (BRANCH_HAS_NO_PR.test(r.stderr)) return { ref: null, triesGlab: false }
  if (NOT_ON_A_BRANCH.test(r.stderr)) return { ref: await detachedRef(), triesGlab: false }
  if (NO_BRANCH_TO_LOOK_UP.test(r.stderr)) return { ref: known, triesGlab: NO_GITHUB_REMOTE.test(r.stderr) }
  const why = asksForSignIn(r) ? null : runFailureOf(r, TIMED_OUT_CODE, at)
  if (why) onFailure(why)

  return { ref: known, triesGlab: false }
}

function urlRef(json: string): string | null {
  try {
    return prRefs(String((JSON.parse(json) as { url?: unknown }).url ?? ''))[0] ?? null
  } catch {
    return null
  }
}
