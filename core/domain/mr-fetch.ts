import type { PrFetchFailure, PrView } from '../../types'
import { gitlabParts, glabHostname } from './forge'
import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from './gh'
import { morePageQuery, nextCursor, type PagedList, withPage } from './mr-pages'
import {
  glabAsksForSignIn,
  glabFailureOf,
  MRS_PER_QUERY,
  type MrNode,
  mrsQuery,
  readMrNode,
  readMrsAnswer,
} from './mr-query'
import type { GhRun } from './pr-fetch'
import { parseRef, prRefs } from './pr-refs'

/** A read PR's view, before the fetch adds whether it was seen open. */
type ReadView = Omit<PrView, 'wasSeenOpen'>

/** What one query read: each PR's view or why it could not be read, or why the whole query failed. */
export type ChunkRead =
  | { failure: PrFetchFailure }
  | { prs: Record<string, { view: ReadView | null; error: string | null; isNoPr?: boolean }>; isSignedOut: boolean }

/** The GitLab merge requests of `refs` in queries of `MRS_PER_QUERY`, each on one host, since glab asks one host at a time. */
export function mrChunks(refs: string[]): { host: string; refs: string[] }[] {
  const byHost = new Map<string, string[]>()
  for (const ref of refs) {
    const { host } = gitlabParts(parseRef(ref).repo)
    byHost.set(host, [...(byHost.get(host) ?? []), ref])
  }

  return [...byHost.entries()].flatMap(([host, hostRefs]) =>
    Array.from({ length: Math.ceil(hostRefs.length / MRS_PER_QUERY) }, (_, n) => ({
      host,
      refs: hostRefs.slice(n * MRS_PER_QUERY, (n + 1) * MRS_PER_QUERY),
    })),
  )
}

/** Reads one chunk of merge requests through glab. An answer with no viewer means glab sent no sign-in to the host. */
export async function readMrChunk(
  glab: GhRun,
  chunk: { host: string; refs: string[] },
  now: () => number | Promise<number>,
): Promise<ChunkRead> {
  const r = await glab([
    'api',
    'graphql',
    '--hostname',
    glabHostname(chunk.host),
    '-f',
    `query=${mrsQuery(chunk.refs)}`,
  ])
  const fetchedAt = await now()
  const failure = glabFailureOf(r, TIMED_OUT_CODE, fetchedAt)
  const answer = failure ? null : readMrsAnswer(r.stdout, chunk.refs)
  if (!answer)
    return {
      failure: failure ?? { kind: 'error', at: fetchedAt, text: "GitLab's answer could not be read", forge: 'gitlab' },
    }
  const viewer = answer.viewer ?? undefined
  const prs = Object.fromEntries(
    await Promise.all(
      chunk.refs.map(async ref => {
        const { node, error } = answer.mrs[ref] ?? { node: null, error: null }
        const whole = node ? await withAllPages(glab, chunk.host, ref, node) : null
        return [ref, { view: whole ? { ...readMrNode(ref, whole, viewer), fetchedAt } : null, error }] as const
      }),
    ),
  )

  return { prs, isSignedOut: answer.viewer === null }
}

/** The most pages of one list a read follows: 1,000 discussions, or 1,000 jobs. */
const MAX_PAGES = 10

const PAGED_LISTS: PagedList[] = ['discussions', 'jobs']

/**
 * The node with the later pages of its discussions and of its head pipeline's jobs, up to `MAX_PAGES` of each. A page
 * that fails ends that list's read with the pages before it; GitLab's merge status still says when unresolved threads
 * or the pipeline stop the merge.
 */
async function withAllPages(glab: GhRun, host: string, ref: string, node: MrNode): Promise<MrNode> {
  let whole = node
  for (const list of PAGED_LISTS) {
    for (let page = 1; page < MAX_PAGES; page++) {
      const cursor = nextCursor(whole, list)
      if (!cursor) break
      const query = morePageQuery(ref, list, cursor)
      const r = await glab(['api', 'graphql', '--hostname', glabHostname(host), '-f', `query=${query}`])
      const next = r.exitCode === 0 ? withPage(whole, list, r.stdout) : null
      if (!next) break
      whole = next
    }
  }

  return whole
}

/** What glab prints when the branch has no merge request: an empty list. */
const NO_MRS = /^\s*\[\s*\]\s*$/

/** What glab prints on a detached HEAD, which gives it no branch to look up. */
const NOT_ON_A_BRANCH = /could not determine current branch|not on any branch/i

/**
 * What glab prints when the folder gives it no GitLab project to look up, which is no failure: a folder outside a
 * repository, a repository with no remote, or one whose remotes are on no GitLab host glab knows.
 */
const NO_PROJECT_TO_LOOK_UP =
  /not a git repository|no git remotes found|none of the git remotes configured for this repository (?:point to a known GitLab host|correspond)/i

/**
 * The ref of the branch's newest merge request, in any state, from glab, as `gh pr view` finds a branch's PR.
 * `known` stays the branch's merge request when the lookup fails, except when the branch has none, and on a detached
 * HEAD, which `detachedRef` answers. `onFailure` hears why, except when the folder has nothing to look up or glab did
 * not start, which is no failure.
 */
export async function branchMrRef(
  glab: GhRun,
  known: string | null,
  at: number,
  onFailure: (f: PrFetchFailure) => void,
  detachedRef: () => Promise<string | null>,
): Promise<string | null> {
  const r = await glab([
    'api',
    '-X',
    'GET',
    'projects/:fullpath/merge_requests',
    '-F',
    'source_branch=:branch',
    '-F',
    'per_page=1',
  ])
  if (r.exitCode === UNSTARTABLE_CODE) return known
  if (r.exitCode === 0 && NO_MRS.test(r.stdout)) return null
  if (r.exitCode === 0) return firstMrRef(r.stdout) ?? known
  if (NOT_ON_A_BRANCH.test(r.stderr)) return detachedRef()
  if (NO_PROJECT_TO_LOOK_UP.test(r.stderr)) return known
  const why = glabAsksForSignIn(r) ? null : glabFailureOf(r, TIMED_OUT_CODE, at)
  if (why) onFailure(why)

  return known
}

function firstMrRef(json: string): string | null {
  try {
    const [first] = JSON.parse(json) as { web_url?: unknown }[]
    return prRefs(String(first?.web_url ?? ''))[0] ?? null
  } catch {
    return null
  }
}
