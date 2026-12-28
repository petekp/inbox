import {
  ageOf,
  splitLinked,
  fetchFailureWords,
  fetchTracked,
  isLimitInForce,
  NO_PR_SHARED,
  PR_SHARED_MS,
  PRS_REFRESH_MS,
  tabPrs,
  timedOutText,
} from '../domain/pr-fetch'
import { cliName, forgeOfRef, forgeOfRepo } from '../domain/forge'
import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../domain/gh'
import type { GhRun } from '../domain/pr-fetch'
import { prRefs } from '../domain/pr-refs'
import { type MrHostRefusal, mrHostReader, mrsByHost } from '../domain/mr-hosts'
import { rerunArgs } from '../view/pr-press'
import type { Effect } from '../view/press-reducer'
import { withFetchedPrs, withoutNoPrs } from './session-presses'
import { AWAY_MS, lastHereOf } from '../domain/presence'
import type { Session } from '../../types'
import type { SessionHost } from './session-host'

/** How old the PRs may get while no look on screen follows them, where they only feed the counts. */
export const PRS_HIDDEN_REFRESH_MS = 10 * 60_000
const NEW_PR_FETCH_MS = 15_000

/** The tab a look has on screen now, or null while none is, as when the pane is hidden or folded. */
export type TabOnScreen = string | null

/** Whether the session tracks a PR that was open when last read. */
function hasOpenPr(s: Pick<Session, 'ledger' | 'prViews'>): boolean {
  const { views, branchRef } = s.prViews
  const { tracked } = splitLinked(s.prViews, s.ledger)
  const refs = branchRef === null ? tracked : [...tracked, branchRef]

  return refs.some(ref => views[ref]?.state === 'OPEN')
}

/**
 * Whether the Status on screen has an open PR to follow. It says that nothing needs the person only while each open PR
 * was read within `PR_FRESH_MS`, so without these reads that line would come and go in a quiet hour.
 */
function isStatusFollowingPrs(s: Pick<Session, 'ledger' | 'prViews'>, tab: TabOnScreen): boolean {
  return tab === 'overview' && hasOpenPr(s)
}

/**
 * Whether a terminal was left open on its Status: for `AWAY_MS` the person typed and pressed nothing in the session and
 * the Status did not come on screen. A terminal cannot tell that its window is behind another one, so its host stops
 * reading the PRs on a timer then, or each terminal left open would read them all night.
 */
export function isStatusLeftOpen(s: Session, tab: TabOnScreen, now: number): boolean {
  const here = Math.max(lastHereOf(s)?.at ?? -Infinity, s.ledger.overview?.look?.startedAt ?? -Infinity)

  return tab === 'overview' && now - here >= AWAY_MS
}

/** Reads the PRs, when they are due, for a look that shows the Status through another host. */
export async function refreshStatusPrs<S extends Session>(
  host: Pick<SessionHost<S>, 'read' | 'refreshPrsIfDue'>,
): Promise<void> {
  if (host.refreshPrsIfDue && hasOpenPr(await host.read())) await host.refreshPrsIfDue('overview')
}

/** The tracked PRs no fetch has tried: those with no view and no `unread` entry. */
export function untriedPrs(s: Pick<Session, 'ledger' | 'prViews'>): string[] {
  const { views, unread = {} } = s.prViews

  return splitLinked(s.prViews, s.ledger).tracked.filter(ref => !(ref in views) && !(ref in unread))
}

/**
 * True when `effects` open a GitHub page of a PR the session tracks, such as the PR, one of its comments, or its checks.
 * The person may look at the PR there and come back, so a press that opens one also reads the PRs.
 */
export function opensTrackedPr(s: Pick<Session, 'ledger' | 'prViews'>, effects: Effect[]): boolean {
  const { branchRef } = s.prViews
  const read = [...splitLinked(s.prViews, s.ledger).tracked, ...(branchRef ? [branchRef] : [])]
  const refs = new Set(read.map(ref => ref.toLowerCase()))

  return effects.some(e => e.kind === 'open' && prRefs(e.target).some(ref => refs.has(ref.toLowerCase())))
}

/**
 * True when a change put a PR on the PRs tab that it did not show before: one the session linked, or one the agent's
 * order ranks. A host then reads the PRs at once rather than wait for `isPrFetchDue`.
 */
export function addsTabPr(before: Pick<Session, 'ledger'>, after: Pick<Session, 'ledger'>): boolean {
  const shown = new Set(tabPrs(before.ledger))

  return tabPrs(after.ledger).some(ref => !shown.has(ref))
}

/**
 * True when the PRs are due for a fetch: none was fetched yet, the last is old, or, once `NEW_PR_FETCH_MS` has passed
 * since the last, a tracked PR no fetch has tried waits for its first read or the agent replied since, as after a push
 * that fixed a PR. A PR a fetch could not read is in `unread`, so it waits for the PRs to be old, and so does every GitHub
 * PR while the mod's `isGhMissing` is set, and every GitLab merge request while `isGlabMissing` is. The last is old after `PRS_REFRESH_MS` while the PRs tab is on screen, or the Status with an open PR, and after
 * `PRS_HIDDEN_REFRESH_MS` otherwise, since every session spends from one GitHub budget and the PRs then only feed the
 * counts.
 */
export function isPrFetchDue(s: Session, lastFetchedAt: number | undefined, now: number, tab: TabOnScreen): boolean {
  if (lastFetchedAt === undefined) return true
  const elapsed = ageOf(lastFetchedAt, now)
  const isFollowing = tab === 'prs' || isStatusFollowingPrs(s, tab)
  if (elapsed >= (isFollowing ? PRS_REFRESH_MS : PRS_HIDDEN_REFRESH_MS)) return true
  if (elapsed < NEW_PR_FETCH_MS) return false
  if ((s.presence.lastReplyAt ?? 0) > lastFetchedAt) return true

  return untriedPrs(s).some(ref => (forgeOfRef(ref) === 'gitlab' ? !s.prViews.isGlabMissing : !s.prViews.isGhMissing))
}

/**
 * Whether the mod's poll tick fetches: the person is around or the Status on screen follows an open PR, the session
 * tracks a PR or shows its PRs tab, no fetch runs or waits, as `prViews.isFetching` says, and `isPrFetchDue` says the
 * PRs are due. A fetch queued behind a running one would read the PRs again as soon as that one ends.
 */
export function isPrPollDue(
  s: Session,
  poll: { lastFetchedAt: number | undefined; now: number; tab: TabOnScreen; isAway: boolean },
): boolean {
  const hasNothingToRead = poll.tab !== 'prs' && tabPrs(s.ledger).length === 0 && s.prViews.branchRef === null
  const isPaused = poll.isAway && !isStatusFollowingPrs(s, poll.tab)
  if (isPaused || hasNothingToRead || s.prViews.isFetching) return false

  return isPrFetchDue(s, poll.lastFetchedAt, poll.now, poll.tab)
}

/** The fetch that runs once a session's running fetch ends, with the run it shares among the asks for it. */
type Following = { run: Promise<void>; fetch: () => Promise<void>; isPress: boolean }

/** Which sessions have a PR fetch running, and when each last ended. `onChange` hears changes between busy and idle. */
export function prFetchTracker(
  now: () => number,
  onChange: (id: string) => void = () => undefined,
): {
  isFetching(id: string): boolean
  /**
   * Runs `fetch` when no fetch is running for `id` and `isPrFetchDue` says the PRs are due for `tab`. Returns the
   * run, which never rejects, or null when nothing started.
   */
  fetchWhenDue(id: string, s: Session, tab: TabOnScreen, fetch: () => Promise<void>): Promise<void> | null
  /**
   * Runs `fetch` as a press, an open of a PR's page or a new PR on the tab asks: now, or once the fetch running for `id`
   * ends, since that fetch may have read the PRs before the ask. Asks during one running fetch share the fetch after
   * it, which is the first press's `fetch` when `isPress` marks one, else the first ask's. Returns the run, which
   * never rejects.
   */
  fetchNow(id: string, fetch: () => Promise<void>, isPress?: boolean): Promise<void>
} {
  const running = new Map<string, Promise<void>>()
  const following = new Map<string, Following>()
  const endedAt = new Map<string, number>()
  const start = (id: string, fetch: () => Promise<void>) => {
    const wasFetching = running.has(id)
    const run = new Promise<void>(resolve => resolve(fetch()))
      .catch(() => undefined)
      .then(() => {
        if (following.has(id)) return
        const at = now()
        for (const [key, ended] of endedAt) {
          if (at - ended < PRS_HIDDEN_REFRESH_MS) break
          endedAt.delete(key)
        }
        endedAt.delete(id)
        endedAt.set(id, at)
        running.delete(id)
        onChange(id)
      })
    running.set(id, run)
    if (!wasFetching) onChange(id)

    return run
  }

  return {
    isFetching: id => running.has(id),
    fetchWhenDue: (id, s, tab, fetch) =>
      running.has(id) || !isPrFetchDue(s, endedAt.get(id), now(), tab) ? null : start(id, fetch),
    fetchNow: (id, fetch, isPress = false) => {
      const current = running.get(id)
      if (!current) return start(id, fetch)
      const waiting = following.get(id)
      if (waiting) {
        if (isPress && !waiting.isPress) Object.assign(waiting, { fetch, isPress })
        return waiting.run
      }
      const next: Following = {
        fetch,
        isPress,
        run: current.then((): Promise<void> => {
          following.delete(id)
          return start(id, next.fetch)
        }),
      }
      following.set(id, next)

      return next.run
    },
  }
}

/**
 * Fetches the PRs the session tracks and merges them in. `findsBranchPr` also looks up the current branch's PR.
 * `isPress` says a press asked, so every tracked PR is read now, even under a limit error, whose answer says
 * whether the limit still holds. Otherwise a view another session of the host read lately stands in, and a limit
 * error any session met stops the fetch until the limit resets, with the limit shown in this session's views and its
 * PRs with no view in `unread`.
 * GitLab merge requests are read through glab, and a GitHub limit does not stop them. Returns without fetching when
 * the tools the PRs need cannot start: gh for GitHub PRs, or for the branch's PR outside a GitLab repository, and
 * glab for GitLab merge requests, or for the branch's merge request in a GitLab repository. A gh found again counts as
 * found only once the fetch reports, so the tab keeps the notice it showed while the fetch runs.
 */
export async function fetchPrs<S extends Session>(
  host: Pick<SessionHost<S>, 'now' | 'read' | 'update' | 'gh' | 'glab'>,
  findsBranchPr: boolean,
  isPress = false,
): Promise<void> {
  const s = await host.read()
  const shared = (await host.gh.shared?.read()) ?? NO_PR_SHARED
  const now = await host.now()
  const mrHostRefusal = mrHostReader(host.gh.run(s, 'sh', () => undefined))
  const need = await toolsNeeded(s, mrHostRefusal)
  const ghLimit = !isPress && shared.limit && isLimitInForce(shared.limit, now) ? shared.limit : null
  if (ghLimit && !need.hasMrs) {
    const limit = ghLimit
    await host.update(cur => {
      const skipped = untriedPrs(cur)
      if (cur.prViews.failure?.at === limit.at && skipped.length === 0) return cur
      const unread = {
        ...cur.prViews.unread,
        ...Object.fromEntries(skipped.map(ref => [ref, fetchFailureWords(limit)])),
      }

      return { ...cur, prViews: { ...cur.prViews, failure: limit, ...(skipped.length > 0 ? { unread } : {}) } }
    })
    return
  }
  const unstartable = new Set<'gh' | 'glab'>()
  const runOf = (tool: 'gh' | 'glab', bin: string | null): GhRun | null =>
    bin === null ? null : host.gh.run(s, bin, () => unstartable.add(tool))
  const find = async () => ({
    gh: need.gh ? await host.gh.find() : null,
    glab: need.glab ? await host.glab.find() : null,
  })
  const lazyRun = (tool: 'gh' | 'glab', findBin: () => Promise<string | null>): GhRun => {
    let found: Promise<GhRun | null> | null = null
    return async args => {
      found ??= findBin().then(bin => runOf(tool, bin))
      const run = await found
      return run ? run(args) : { exitCode: UNSTARTABLE_CODE, stdout: '', stderr: `${tool} was not found` }
    }
  }
  const runsOf = (b: { gh: string | null; glab: string | null }) => ({
    gh: ghLimit ? null : b.gh !== null ? runOf('gh', b.gh) : need.mayUseGh ? lazyRun('gh', () => host.gh.find()) : null,
    glab: b.glab !== null ? runOf('glab', b.glab) : need.mayUseGlab ? lazyRun('glab', () => host.glab.find()) : null,
    ghLimit,
    program: (bin: 'git' | 'ls') => host.gh.run(s, bin, () => undefined),
    mrHostRefusal,
  })
  let bins = await find()
  const isAllMissing = (b: typeof bins) =>
    (need.gh || need.glab) && (!need.gh || b.gh === null) && (!need.glab || b.glab === null)
  const noteMissing = async (b: typeof bins) => {
    host.gh.noteMissing(need.gh && b.gh === null)
    const isGlabMissing = need.glab && b.glab === null
    await host.update(cur =>
      cur.prViews.isGlabMissing === isGlabMissing || (!isGlabMissing && cur.prViews.isGlabMissing === undefined)
        ? cur
        : { ...cur, prViews: { ...cur.prViews, isGlabMissing } },
    )
  }
  if (isAllMissing(bins)) return noteMissing(bins)
  const fetchWith = (b: typeof bins) =>
    fetchTracked(
      runsOf(b),
      s.prViews,
      s.ledger,
      { findsBranchPr, isPress, placeForge: need.placeForge },
      () => host.now(),
      shared.views,
    )
  let fetch = await fetchWith(bins)
  if (unstartable.size > 0) {
    if (unstartable.has('gh')) host.gh.forget()
    if (unstartable.has('glab')) host.glab.forget()
    const refound = await find()
    if (isAllMissing(refound)) return noteMissing(refound)
    const isChanged = refound.gh !== bins.gh || refound.glab !== bins.glab
    bins = refound
    if (isChanged) fetch = await fetchWith(bins)
  }
  const {
    views: fetched,
    branchRef,
    isGhSignedOut,
    isGlabSignedOut,
    failure,
    read,
    unread,
    noPrs,
    isGithubAnswered,
  } = fetch
  const at = await host.now()
  const isGithubLimit = failure?.kind === 'limit' && !failure.forge
  await host.gh.shared?.write(cur => ({
    views: Object.fromEntries(
      [
        ...Object.entries(cur.views),
        ...read.flatMap(ref => (fetched[ref] ? [[ref, fetched[ref]] as const] : [])),
      ].filter(([, view]) => ageOf(view.fetchedAt, at) < PR_SHARED_MS),
    ),
    limit: isGithubLimit ? failure : isGithubAnswered ? null : cur.limit,
  }))
  host.gh.noteMissing(need.gh && bins.gh === null)
  const glab = { isSignedOut: isGlabSignedOut, isMissing: need.glab && bins.glab === null }
  await host.update(cur =>
    withoutNoPrs(withFetchedPrs(cur, fetched, branchRef, isGhSignedOut, at, failure, unread, glab), noPrs),
  )
}

/**
 * Which tools a fetch needs, so a missing one shows its notice, and which it may use, which it looks for only once it
 * runs one. gh is needed for a tracked GitHub PR, and for the
 * branch's PR unless the folder's repository is on GitLab, or the session tracks only GitLab merge requests in a folder
 * whose repository the inbox could not tell. glab is needed for a tracked GitLab merge request on a host
 * it is set up for, and for the branch's merge request in a GitLab repository. `hasMrs` says whether the session tracks any. A tool that may find the branch's PR shows no notice when it is missing.
 */
async function toolsNeeded(
  s: Session,
  mrHostRefusal: MrHostRefusal,
): Promise<{
  gh: boolean
  glab: boolean
  hasMrs: boolean
  mayUseGh: boolean
  mayUseGlab: boolean
  placeForge: ReturnType<typeof forgeOfRepo> | null
}> {
  const placeForge = s.place?.repo ? forgeOfRepo(s.place.repo) : null
  const refs = [...splitLinked(s.prViews, s.ledger).tracked, ...(s.prViews.branchRef ? [s.prViews.branchRef] : [])]
  const hasGithub = refs.some(ref => forgeOfRef(ref) === 'github')
  const mrs = refs.filter(ref => forgeOfRef(ref) === 'gitlab')
  const hasMrs = mrs.length > 0
  const { onKnownHosts } = await mrsByHost(mrs, mrHostRefusal)

  return {
    gh: hasGithub || placeForge === 'github' || (placeForge === null && !hasMrs),
    glab: onKnownHosts.length > 0 || placeForge === 'gitlab',
    hasMrs,
    mayUseGh: placeForge !== 'gitlab',
    mayUseGlab: placeForge !== 'github',
    placeForge,
  }
}

/**
 * GitHub's refusal of a re-run while the run is running, as gh prints it: "run 77 cannot be rerun; This workflow is
 * already running". The run is running, which is what the press asked for.
 */
const ALREADY_RUNNING = /already running/i

/**
 * Asks GitHub to re-run a workflow run's failed jobs, or GitLab to retry a pipeline's failed jobs. Returns why it could
 * not, or null when the run is running.
 */
export async function rerunRun<S extends Session>(
  host: Pick<SessionHost<S>, 'read' | 'gh' | 'glab'>,
  e: Extract<Effect, { kind: 'rerun' }>,
): Promise<string | null> {
  const forge = forgeOfRepo(e.repo)
  const s = await host.read()
  const refusal = forge === 'gitlab' ? await mrHostReader(host.gh.run(s, 'sh', () => undefined))(e.repo) : null
  if (refusal) return refusal.text
  const tool = forge === 'gitlab' ? host.glab : host.gh
  const cli = cliName(forge)
  const bin = await tool.find()
  if (bin === null) return `the inbox could not find ${cli}`
  const r = await host.gh.run(s, bin, () => tool.forget())(rerunArgs(e))
  if (r.exitCode === 0 || ALREADY_RUNNING.test(r.stderr)) return null

  return r.exitCode === TIMED_OUT_CODE
    ? timedOutText(forge)
    : r.stderr.trim().split('\n')[0] || `${cli} exited with ${r.exitCode}`
}
