import type { Ledger, PrFetchFailure, PrView, PrViews, Session } from '../../types'
import { GH_TIMEOUT_MS, isDetachedOnPurpose, type ProgramRun, TIMED_OUT_CODE, UNSTARTABLE_CODE } from './gh'
import type { SessionPrs } from './help-steps'
import { cliName, type Forge, forgeName, forgeOfRef, prNumberText } from './forge'
import { branchMrRef, type ChunkRead, mrChunks, readMrChunk } from './mr-fetch'
import { glabAsksForSignIn } from './mr-query'
import {
  asksForSignIn,
  limitResetOf,
  PRS_PER_QUERY,
  prsQuery,
  readPrNode,
  readPrsAnswer,
  runFailureOf,
} from './pr-query'
import { isKeptPr } from './prs'
import { parseRef, prRefs } from './pr-refs'
import { clockTime } from './text'

export const MAX_PRS = 12

/** The most PRs an agent's order can rank. They are tracked beyond `MAX_PRS`. */
export const MAX_ORDERED_PRS = 30

/** How long a view read by any session of the host stands in for a fresh read, in a fetch no press asked for. */
export const PR_SHARED_MS = 120_000

/** How old the PRs may get while the PRs tab is shown. */
export const PRS_REFRESH_MS = 120_000
/** How often a host asks `isPrFetchDue`. Far under `PRS_REFRESH_MS`, since that counts from when the last fetch ended, after the tick that started it. */
export const PR_POLL_MS = 15_000

/** How often a closed PR is read again, since one can be reopened, but rarely and never in a hurry. */
export const CLOSED_PR_REFRESH_MS = 60 * 60_000

/** How long a fetch waits after a limit error whose reset time GitHub did not give. */
export const LIMIT_RETRY_MS = 5 * 60_000

/** The ledger's PR links, the agent's order of them, and the PRs the session made. */
export type PrLinks = Pick<Ledger, 'prs' | 'prOrder' | 'madePrs'>

/** Runs gh with these arguments in the session's folder. A run that cannot start or does not finish ends with code -1. */
export type GhRun = (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

/**
 * What every session of a host shares about GitHub: the views any of them read lately, and the limit error the last
 * one met, so one limit stops every session's polling until it resets.
 */
export type PrShared = { views: Record<string, PrView>; limit: Extract<PrFetchFailure, { kind: 'limit' }> | null }

export const NO_PR_SHARED: PrShared = { views: {}, limit: null }

/**
 * How a fetch was asked for: whether it looks up the branch's PR, and whether a press asked for it. `placeForge` is
 * the forge of the session folder's repository, null when no remote is on a forge the inbox knows, and absent when
 * unknown.
 */
export type FetchAsk = { findsBranchPr: boolean; isPress: boolean; placeForge?: Forge | null }

export function linkedPrs(prs: string[], refs: string[]): string[] {
  return [...prs.filter(r => !refs.includes(r)), ...refs]
}

/** The PRs on the tab: those the session linked, then those the agent's order ranks that the person did not dismiss. */
export function tabPrs(links: PrLinks): string[] {
  const order = links.prOrder
  const ranked = (order?.refs ?? []).filter(ref => !links.prs.includes(ref) && !order?.dismissed.includes(ref))

  return [...links.prs, ...ranked]
}

/**
 * The PRs an item's steps name: those on the tab and the branch's PR. A PR named by its number alone is looked up among
 * them, then in the session's repository: the branch PR's, which gh read, else its folder's GitHub remote.
 */
export function sessionPrs(s: Pick<Session, 'ledger' | 'prViews' | 'place'>): SessionPrs {
  const { branchRef, views } = s.prViews
  const linked = tabPrs(s.ledger)
  const refs = branchRef ? [...linked, branchRef] : linked

  return {
    tracked: refs.map(ref => ({ ref, url: views[ref]?.url ?? null })),
    repo: branchRef ? parseRef(branchRef).repo : (s.place?.repo ?? null),
  }
}

/**
 * A linked PR the tab leaves out for good, by `isKeptPr`: its view says someone else wrote it and it is not one of
 * `made`, the PRs the session made, or that it was merged or closed before a fetch found it open. A fetch skips it, and
 * a task naming it keeps its Open PR step.
 */
export function isLeftOut(prState: Pick<PrViews, 'views'>, ref: string, made: readonly string[] = []): boolean {
  const view = prState.views[ref]

  return view !== undefined && !isKeptPr(view, made.includes(ref))
}

/**
 * The PRs on the tab it tracks, by `tabPrs`: those the agent's order ranks, and the newest `MAX_PRS` of the rest.
 * `older` names the rest, which the tab does not show.
 */
export function splitLinked(prState: Pick<PrViews, 'views'>, links: PrLinks): { tracked: string[]; older: string[] } {
  const ranked = new Set(links.prOrder?.refs ?? [])
  const shown = tabPrs(links).filter(ref => !isLeftOut(prState, ref, links.madePrs))
  if (shown.length <= MAX_PRS) return { tracked: shown, older: [] }
  const unranked = shown.filter(ref => !ranked.has(ref))
  const older = unranked.slice(0, Math.max(0, unranked.length - MAX_PRS))
  const olderRefs = new Set(older)

  return { tracked: shown.filter(ref => !olderRefs.has(ref)), older }
}

export function olderPrsText(prState: PrViews, links: PrLinks): string | null {
  const { older } = splitLinked(prState, links)
  if (older.length === 0) return null
  const numbers = older.map(ref => prNumberText(ref)).reverse()

  return `${older.length} older ${older.length === 1 ? 'PR' : 'PRs'} not shown: ${numbers.join(', ')}`
}

/** Whether the limit failure still stops fetches at `now`: until it resets, or `LIMIT_RETRY_MS` when GitHub gave no reset. */
export function isLimitInForce(limit: Extract<PrFetchFailure, { kind: 'limit' }> | null, now: number): boolean {
  if (!limit) return false

  return now < (limit.resetsAt ?? limit.at + LIMIT_RETRY_MS)
}

/**
 * Whether a tracked PR's saved view needs no read: a merged PR is final, and a closed one is read again only every
 * `CLOSED_PR_REFRESH_MS`, unless a press asks. A view with an error is read again, since the error may have passed.
 */
function isSettledView(view: PrView | undefined, ask: FetchAsk, now: number): boolean {
  if (!view || view.error !== null) return false
  if (view.state === 'MERGED') return true

  return view.state !== 'OPEN' && !ask.isPress && now - (view.fetchedAt ?? 0) < CLOSED_PR_REFRESH_MS
}

/**
 * Whether a shared view stands in for a read now: another session read it within `PR_SHARED_MS` and since this
 * session last read the PR, and no press asked. This session's own last read never stands in, so a fetch it asks
 * for reads GitHub as it did before sharing.
 */
function isSharedFresh(
  view: PrView | undefined,
  previous: PrView | undefined,
  ask: FetchAsk,
  now: number,
): view is PrView {
  if (view === undefined || ask.isPress) return false
  const readAt = view.fetchedAt ?? 0

  return now - readAt < PR_SHARED_MS && readAt > (previous?.fetchedAt ?? 0)
}

type Fetched = {
  views: Record<string, PrView>
  branchRef: string | null
  /** Whether a gh run asked for a sign-in; null when no run gave an answer. */
  isGhSignedOut: boolean | null
  /** Whether a glab run had no sign-in for a host it read; null when no glab run gave an answer. */
  isGlabSignedOut: boolean | null
  /** Why no PR could be read, or null when the fetch read what it asked for, or asked for nothing. */
  failure: PrFetchFailure | null
  /** The refs whose views this fetch read from GitHub or GitLab, for the host's shared views. */
  read: string[]
  /** Whether a gh run succeeded, which shows that GitHub's limit no longer holds. */
  isGithubAnswered: boolean
  /** Why each PR with no view could not be read, by ref. */
  unread: Record<string, string>
  /** The refs with no view, and not made by the session, whose repository GitHub read and that it says are no PR. */
  noPrs: string[]
}

/**
 * The tools a fetch reads with: gh for GitHub and glab for GitLab, each null when it is not found. `ghLimit` is a
 * GitHub limit still in force, which skips every GitHub read. `program` runs git and ls, which tell whether a detached
 * HEAD is a rebase's or a bisect's.
 */
type FetchRuns = { gh: GhRun | null; glab: GhRun | null; ghLimit?: PrFetchFailure | null; program?: ProgramRun | null }

/** Why a PR on a forge whose tool is missing was not read. */
const missingWords = (forge: Forge) => `${cliName(forge)} was not found`

/** Reads one query's GitHub PRs through gh. */
async function readPrChunk(
  gh: GhRun,
  refs: string[],
  previous: Record<string, PrView>,
  now: () => number | Promise<number>,
): Promise<ChunkRead> {
  const r = await gh(['api', 'graphql', '-f', `query=${prsQuery(refs)}`])
  const fetchedAt = await now()
  const failure = runFailureOf(r, TIMED_OUT_CODE, fetchedAt)
  const answer = failure ? null : readPrsAnswer(r.stdout, refs)
  if (!answer)
    return { failure: failure ?? { kind: 'error', at: fetchedAt, text: "GitHub's answer could not be read" } }
  const prs = Object.fromEntries(
    refs.map(ref => {
      const { node, error, threadsError, isNoPr } = answer.prs[ref]!
      const view = node ? { ...readPrNode(ref, node, answer.viewer, previous[ref], threadsError), fetchedAt } : null
      return [ref, { view, error, isNoPr }]
    }),
  )

  return { prs, isSignedOut: false }
}

/**
 * Reads the PRs the session tracks: GitHub PRs through gh, in one GraphQL query for every `PRS_PER_QUERY` of them,
 * and GitLab merge requests through glab, by `mrChunks`. Only `findsBranchPr` looks up the branch's PR, with one
 * more run: through glab when the folder's repository is on GitLab, else through gh, and then through glab when gh is
 * missing or finds no GitHub remote. Otherwise the last one found is read by its ref. A newly found branch PR counts
 * once a view says who wrote it, and only when that is not someone else, unless the session made it. A merged PR is
 * not read again, a closed one only now and then, and a view in `shared` that another session read lately, and since this session last
 * read the PR, stands in for a read, unless a press asked. A PR that could not be read keeps its last view: with the
 * reason on it when the cause is its own, and with none when its whole query failed, since `failure` then says why
 * once. A PR with no view goes in `unread` with the reason, its own or the whole query's.
 */
export async function fetchTracked(
  runs: FetchRuns,
  state: PrViews,
  links: PrLinks,
  ask: FetchAsk,
  now: () => number | Promise<number>,
  shared: Record<string, PrView> = {},
): Promise<Fetched> {
  let isGhSignedOut: boolean | null = null
  let isGlabSignedOut: boolean | null = null
  let failure: PrFetchFailure | null = null
  let lookupFailure: PrFetchFailure | null = null
  let isGithubAnswered = false
  const answered = (r: { exitCode: number }) => r.exitCode !== UNSTARTABLE_CODE && r.exitCode !== TIMED_OUT_CODE
  const ghRun = runs.gh
  const glabRun = runs.glab
  const gh: GhRun | null = ghRun
    ? async args => {
        const r = await ghRun(args)
        if (answered(r)) isGhSignedOut = isGhSignedOut === true || asksForSignIn(r)
        if (r.exitCode === 0) isGithubAnswered = true
        return r
      }
    : null
  const glab: GhRun | null = glabRun
    ? async args => {
        const r = await glabRun(args)
        if (answered(r)) isGlabSignedOut = isGlabSignedOut === true || glabAsksForSignIn(r)
        return r
      }
    : null
  const { tracked } = splitLinked(state, links)
  const at = await now()
  const onLookupFailure = (f: PrFetchFailure) => (lookupFailure = f)
  const detachedRef = async () =>
    runs.program && (await isDetachedOnPurpose(runs.program)) === false ? null : state.branchRef
  const foundRef = ask.findsBranchPr
    ? await branchRefOf({ gh, glab, detachedRef }, ask.placeForge, state.branchRef, at, onLookupFailure)
    : state.branchRef
  const refs = [...new Set(foundRef ? [...tracked, foundRef] : tracked)]
  const views: Record<string, PrView> = {}
  const toRead: string[] = []
  for (const ref of refs) {
    const previous = state.views[ref]
    const fresh = shared[ref]
    if (isSettledView(previous, ask, at)) continue
    if (isSharedFresh(fresh, previous, ask, at)) views[ref] = withSeen(fresh, previous)
    else toRead.push(ref)
  }
  const github = toRead.filter(ref => forgeOfRef(ref) === 'github')
  const chunks = [
    ...Array.from({ length: Math.ceil(github.length / PRS_PER_QUERY) }, (_, n) => ({
      forge: 'github' as const,
      host: '',
      refs: github.slice(n * PRS_PER_QUERY, (n + 1) * PRS_PER_QUERY),
    })),
    ...mrChunks(toRead.filter(ref => forgeOfRef(ref) === 'gitlab')).map(c => ({ forge: 'gitlab' as const, ...c })),
  ]
  const read: string[] = []
  const unread: Record<string, string> = {}
  const noPrs: string[] = []
  const skipped = new Map<string, string | null>()
  let isAnswered = false
  for (const chunk of chunks) {
    const run = chunk.forge === 'gitlab' ? glab : gh
    const limit = chunk.forge === 'github' ? (runs.ghLimit ?? null) : null
    if (!run || limit) {
      if (limit) failure ??= limit
      for (const ref of chunk.refs) skipped.set(ref, run || limit ? null : missingWords(chunk.forge))
      continue
    }
    const result =
      chunk.forge === 'gitlab'
        ? await readMrChunk(run, chunk, now)
        : await readPrChunk(run, chunk.refs, state.views, now)
    if ('failure' in result) {
      failure ??= result.failure
      for (const ref of chunk.refs) skipped.set(ref, null)
      continue
    }
    isAnswered = true
    if (chunk.forge === 'gitlab' && result.isSignedOut) isGlabSignedOut = true
    for (const ref of chunk.refs) {
      const previous = state.views[ref]
      const { view, error, isNoPr } = result.prs[ref] ?? { view: null, error: null }
      if (view) {
        read.push(ref)
        views[ref] = withSeen(view, previous)
      } else if (previous) views[ref] = { ...previous, error }
      else if (isNoPr && !links.madePrs?.includes(ref)) noPrs.push(ref)
      else if (error) unread[ref] = error
    }
  }
  // The lookup's failure counts only when no query answered, since a query reads the known branch PR without it.
  if (failure === null && !isAnswered && lookupFailure) failure = lookupFailure
  if (failure?.kind === 'limit' && failure.resetsAt === null && !failure.forge && gh) {
    const limits = await gh(['api', 'rate_limit'])
    failure = { ...failure, resetsAt: limits.exitCode === 0 ? limitResetOf(limits.stdout) : null }
  }
  for (const [ref, why] of skipped) {
    const words = why ?? (failure ? fetchFailureWords(failure) : null)
    if (!state.views[ref] && words) unread[ref] = words
  }
  const branchView = foundRef ? (views[foundRef] ?? state.views[foundRef]) : undefined
  const isUnreadNew = foundRef !== state.branchRef && branchView === undefined
  const isOthers = branchView?.isYours === false && !links.madePrs?.includes(foundRef ?? '')
  const branchRef = isUnreadNew || isOthers ? null : foundRef

  return { views, branchRef, isGhSignedOut, isGlabSignedOut, failure, read, unread, noPrs, isGithubAnswered }
}

/** A fetch failure in a few words, as the Refresh press's result gives it: "GitHub's limit resets at 4:46 PM". */
export function fetchFailureWords(f: PrFetchFailure): string {
  const forge = forgeName(f.forge ?? 'github')
  switch (f.kind) {
    case 'limit':
      return f.resetsAt === null ? `${forge}'s limit is used up` : `${forge}'s limit resets at ${clockTime(f.resetsAt)}`
    case 'unreachable':
      return `could not reach ${forge}`
    case 'timed-out':
      return timedOutText(f.forge ?? 'github')
    case 'error':
      return f.text
  }
}

/** `view` as this session keeps it: seen open once this fetch, or one before it in this session, found it open. */
function withSeen(view: Omit<PrView, 'wasSeenOpen'>, previous: PrView | undefined): PrView {
  return { ...view, wasSeenOpen: view.state === 'OPEN' || previous?.wasSeenOpen === true }
}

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
async function branchRefOf(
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

/** What a gh or glab run still running at its timeout says. */
export function timedOutText(forge: Forge): string {
  return `${cliName(forge)} did not answer within ${GH_TIMEOUT_MS / 1000} seconds`
}

export const GH_TIMED_OUT_TEXT = timedOutText('github')
