import type { PrCheck, PrFetchFailure, PrThread, PrView } from '../../types'
import { gitlabParts } from './forge'
import { parseRef } from './pr-refs'

/**
 * How many merge requests one GraphQL query reads. GitLab refuses a query whose complexity passes 200 without a
 * sign-in, or 250 with one, and each merge request's fields cost about 79.
 */
export const MRS_PER_QUERY = 2

/** What one discussion carries: whether it can be and was resolved, and its first and latest note. */
export const DISCUSSION_FIELDS = `fragment DiscussionFields on Discussion {
  id resolvable resolved
  notes(first: 1) { count nodes { author { username } body url createdAt system position { filePath newLine oldLine diffRefs { headSha } } } }
  last: notes(last: 1) { nodes { author { username } body url createdAt } }
}`

/** What one job of a pipeline carries. */
export const JOB_FIELDS = 'name status allowFailure startedAt finishedAt webPath'

/** How many discussions or jobs one page holds, GitLab's most. */
export const PAGE_SIZE = 100

/**
 * What one merge request's node carries: its view fields, who wrote it, its newest commit's date, each reviewer's
 * review state, and the first page of its head pipeline's jobs and of its discussions. Every field is in GitLab's free
 * edition.
 */
const MR_FIELDS = `fragment MrFields on MergeRequest {
  iid title webUrl draft state targetBranch conflicts detailedMergeStatus diffHeadSha mergeable
  approvedBy { nodes { username } }
  reviewers { nodes { mergeRequestInteraction { reviewState } } }
  author { username }
  commits(first: 1) { nodes { committedDate } }
  headPipeline { id jobs(first: ${PAGE_SIZE}, retried: false) { pageInfo { hasNextPage endCursor } nodes { ${JOB_FIELDS} } } }
  discussions(first: ${PAGE_SIZE}) { pageInfo { hasNextPage endCursor } nodes { ...DiscussionFields } }
}
${DISCUSSION_FIELDS}`

const repoAlias = (n: number) => `r${n}`
const mrAlias = (n: number) => `p${n}`

/**
 * One query that reads every merge request of `refs`, all on one GitLab host: each project is an alias, and each
 * merge request an alias under it. Reads the viewer too, to tell the merge requests the viewer wrote.
 */
export function mrsQuery(refs: string[]): string {
  const projects = new Map<string, string[]>()
  for (const ref of refs) {
    const { repo } = parseRef(ref)
    projects.set(repo, [...(projects.get(repo) ?? []), ref])
  }
  const fields = [...projects.entries()].map(([repo, projectRefs], n) => {
    const mrs = projectRefs.map(
      ref =>
        `${mrAlias(refs.indexOf(ref))}: mergeRequest(iid: ${JSON.stringify(parseRef(ref).number)}) { ...MrFields }`,
    )

    return `${repoAlias(n)}: project(fullPath: ${JSON.stringify(gitlabParts(repo).path)}) { ${mrs.join(' ')} }`
  })

  return `query { viewer: currentUser { username } ${fields.join(' ')} }\n${MR_FIELDS}`
}

type User = { username: string } | null

type NoteNode = {
  author: User
  body: string
  url: string | null
  createdAt?: string
  system?: boolean
  position?: {
    filePath: string
    newLine: number | null
    oldLine: number | null
    diffRefs?: { headSha?: string }
  } | null
}

export type DiscussionNode = {
  id: string
  resolvable: boolean
  resolved: boolean
  notes: { count: number; nodes: NoteNode[] }
  last: { nodes: NoteNode[] }
}

export type JobNode = {
  name: string | null
  status: string | null
  allowFailure: boolean
  startedAt: string | null
  finishedAt: string | null
  webPath: string | null
}

/** One page of a list GitLab pages, and where the next page starts. */
export type Page<T> = { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes?: T[] }

/** A merge request's node in the query's answer. */
export type MrNode = {
  iid: string
  title?: string
  webUrl?: string | null
  draft?: boolean
  state?: string
  targetBranch?: string
  conflicts?: boolean
  detailedMergeStatus?: string | null
  diffHeadSha?: string | null
  mergeable?: boolean
  approvedBy?: { nodes?: User[] } | null
  reviewers?: { nodes?: ({ mergeRequestInteraction?: { reviewState?: string | null } | null } | null)[] } | null
  author?: User
  commits?: { nodes?: { committedDate?: string }[] } | null
  headPipeline?: { id: string; jobs?: Page<JobNode> } | null
  discussions?: Page<DiscussionNode> | null
}

type MrsAnswerJson = {
  data?: { viewer?: User } & Record<string, Record<string, MrNode | null> | null>
  errors?: { message?: string; path?: (string | number)[] }[]
}

const msOf = (iso: string | null | undefined): number | undefined => {
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

/** GitLab's merge request states as the inbox names a PR's: a locked one is being merged, so still open. */
const STATES: Record<string, string> = { opened: 'OPEN', locked: 'OPEN', merged: 'MERGED', closed: 'CLOSED' }

/** A job as pass, fail, cancelled, pending or skip. A job allowed to fail passes with a warning on GitLab. */
function bucket(job: JobNode): PrCheck['bucket'] {
  const status = (job.status ?? '').toUpperCase()
  if (status === 'SUCCESS') return 'pass'
  if (status === 'FAILED') return job.allowFailure ? 'pass' : 'fail'
  if (status === 'CANCELED' || status === 'CANCELING') return job.allowFailure ? 'skip' : 'cancelled'
  if (status === 'SKIPPED' || status === 'MANUAL') return 'skip'

  return 'pending'
}

/** The number of a pipeline from its global id, as in "gid://gitlab/Ci::Pipeline/3168774611". */
const pipelineNumber = (id: string | undefined) => /(\d+)$/.exec(id ?? '')?.[1]

/**
 * The head pipeline's jobs as checks. A job's link is its log, on the scheme and host of the merge request's own link,
 * else https on `host`, and `run` its pipeline, which Re-run retries.
 */
function checksOf(node: MrNode, host: string): PrCheck[] {
  const run = pipelineNumber(node.headPipeline?.id)
  const origin = /^https?:\/\/[^/]+/.exec(node.webUrl ?? '')?.[0] ?? `https://${host}`

  return (node.headPipeline?.jobs?.nodes ?? []).map(job => {
    const startedAt = msOf(job.startedAt)
    const finishedAt = msOf(job.finishedAt)
    return {
      name: job.name ?? 'job',
      bucket: bucket(job),
      url: job.webPath ? `${origin}${job.webPath}` : null,
      ...(run ? { run } : {}),
      ...(startedAt ? { startedAt } : {}),
      ...(finishedAt ? { finishedAt } : {}),
    }
  })
}

/**
 * The merge request's open discussions that can be resolved, oldest first, as its threads. A discussion waits on the
 * person unless the viewer wrote its latest note. It is outdated when its note sits on an older version of the diff,
 * which GitLab keeps only when a later commit changed its lines, and its lines changed when no one else replied after
 * the latest commit. A discussion on no file has an empty path.
 */
function threadsOf(node: MrNode, viewer: string | undefined): PrThread[] {
  const headAt = Date.parse(node.commits?.nodes?.[0]?.committedDate ?? '') || null

  return (node.discussions?.nodes ?? [])
    .filter(d => d.resolvable && !d.resolved && d.notes.nodes[0]?.system !== true)
    .map(d => {
      const first = d.notes.nodes[0]
      const last = d.notes.count > 1 ? d.last.nodes[0] : undefined
      const reply = last
        ? {
            author: last.author?.username ?? 'ghost',
            body: last.body.trim(),
            url: last.url ?? '',
            at: Date.parse(last.createdAt ?? '') || null,
          }
        : null
      const position = first?.position ?? null
      const isOutdated = position !== null && !!node.diffHeadSha && position.diffRefs?.headSha !== node.diffHeadSha
      const isAnsweredSince =
        reply !== null && reply.author !== viewer && (headAt === null || reply.at === null || reply.at > headAt)

      return {
        id: d.id,
        author: first?.author?.username ?? 'ghost',
        reply,
        isWaiting: (reply?.author ?? first?.author?.username) !== viewer,
        isOutdated,
        isLinesChanged: isOutdated && !isAnsweredSince,
        path: position?.filePath ?? '',
        line: position ? (position.newLine ?? position.oldLine) : null,
        body: (first?.body ?? '').trim(),
        url: first?.url ?? '',
        at: Date.parse(first?.createdAt ?? '') || null,
      }
    })
}

/**
 * What GitLab's review state means in GitHub's words: changes requested, approvals still needed, or approved. GitLab
 * leaves the merge status `UNCHECKED` until something asks it to check, so each reviewer's own review state counts as
 * well. Only `NOT_APPROVED` says approvals are missing. GitLab's `approved` is not read: on GitLab Free it stays false
 * until someone approves, though no rule requires an approval. While the status is `UNCHECKED`, `mergeBlockerOf`
 * keeps a merge request that may still need approvals from reading ready.
 */
function reviewDecisionOf(node: MrNode): string {
  const reviewStates = (node.reviewers?.nodes ?? []).map(r => r?.mergeRequestInteraction?.reviewState)
  const isChangesRequested =
    node.detailedMergeStatus === 'REQUESTED_CHANGES' || reviewStates.includes('REQUESTED_CHANGES')
  if (isChangesRequested) return 'CHANGES_REQUESTED'
  if (node.detailedMergeStatus === 'NOT_APPROVED') return 'REVIEW_REQUIRED'

  return (node.approvedBy?.nodes ?? []).length > 0 ? 'APPROVED' : ''
}

/**
 * Whether it merges cleanly. GitLab checks a merge request only when asked, so an unchecked one reads mergeable
 * unless its last check found conflicts.
 */
function mergeableOf(node: MrNode): string {
  if (node.conflicts || node.detailedMergeStatus === 'CONFLICT') return 'CONFLICTING'

  return node.detailedMergeStatus === 'CHECKING' || node.detailedMergeStatus === 'PREPARING' ? 'UNKNOWN' : 'MERGEABLE'
}

/**
 * What each merge status that stops a merge says, for the ones no other part of the view shows: the draft state,
 * the review decision, the conflicts and the checks show the rest.
 */
const BLOCKER_WORDS: Record<string, string> = {
  DISCUSSIONS_NOT_RESOLVED: 'threads to resolve',
  NEED_REBASE: 'needs a rebase',
  BLOCKED_STATUS: 'waits on the merge requests it depends on',
  EXTERNAL_STATUS_CHECKS: 'status checks must pass',
  JIRA_ASSOCIATION: 'needs a Jira issue in its title or description',
  MERGE_TIME: 'outside its merge time window',
  SECURITY_POLICIES_VIOLATIONS: 'security policies not met',
  LOCKED_PATHS: 'changes locked paths',
  LOCKED_LFS_FILES: 'changes locked LFS files',
  TITLE_NOT_MATCHING: 'title does not match the required pattern',
  COMMITS_STATUS: 'source branch is missing or has no commits',
  APPROVALS_SYNCING: 'GitLab is syncing approvals',
  CI_MUST_PASS: 'pipeline must pass',
  CI_STILL_RUNNING: 'pipeline still running',
}

/**
 * The merge statuses the person or their agent clears by changing the merge request or its branch. The rest wait on
 * someone else, such as another merge request, a lock or a time window.
 */
const STATUSES_ON_PERSON = new Set([
  'DISCUSSIONS_NOT_RESOLVED',
  'NEED_REBASE',
  'JIRA_ASSOCIATION',
  'SECURITY_POLICIES_VIOLATIONS',
  'TITLE_NOT_MATCHING',
  'COMMITS_STATUS',
  'CI_MUST_PASS',
])

/**
 * Why GitLab will not merge it yet, when the rest of the view does not show it: unresolved threads when none waits
 * on anyone, and the pipeline when no job is failing or running. While the merge status is `UNCHECKED`, GitLab
 * names no failed rule, so `mergeable` decides: it runs every merge rule at once, the approval rule of a paid tier
 * included, and asks GitLab to check the merge status.
 */
function mergeBlockerOf(node: MrNode, checks: PrCheck[], threads: PrThread[]): PrView['mergeBlocker'] | null {
  const status = node.detailedMergeStatus ?? ''
  const isShownElsewhere =
    node.draft === true ||
    node.conflicts === true ||
    checks.some(c => c.bucket === 'fail' || c.bucket === 'pending') ||
    threads.some(t => t.isWaiting)
  const isUncheckedAndStopped = status === 'UNCHECKED' && node.mergeable !== true && !isShownElsewhere
  if (isUncheckedAndStopped) return { text: 'GitLab is still checking whether it can merge', isOnPerson: false }
  const isPipeline = status === 'CI_MUST_PASS' || status === 'CI_STILL_RUNNING'
  if (isPipeline && checks.some(c => c.bucket === 'fail' || c.bucket === 'pending')) return null
  if (status === 'DISCUSSIONS_NOT_RESOLVED' && threads.some(t => t.isWaiting)) return null

  const text = BLOCKER_WORDS[status]

  return text ? { text, isOnPerson: STATUSES_ON_PERSON.has(status) } : null
}

/** A merge request's view from its node, as `readPrNode` reads a GitHub PR's. */
export function readMrNode(
  ref: string,
  node: MrNode,
  viewer: string | undefined,
): Omit<PrView, 'wasSeenOpen' | 'fetchedAt'> {
  const { host } = gitlabParts(parseRef(ref).repo)
  const checks = checksOf(node, host)
  const threads = threadsOf(node, viewer)
  const mergeBlocker = mergeBlockerOf(node, checks, threads)

  return {
    ref,
    number: Number(node.iid),
    title: String(node.title ?? ''),
    url: String(node.webUrl ?? ''),
    isDraft: node.draft === true,
    state: STATES[node.state ?? ''] ?? 'OPEN',
    base: String(node.targetBranch ?? ''),
    mergeable: mergeableOf(node),
    reviewDecision: reviewDecisionOf(node),
    ...(node.diffHeadSha ? { headSha: node.diffHeadSha } : {}),
    checks,
    threads,
    ...(mergeBlocker ? { mergeBlocker } : {}),
    isYours: viewer === undefined || node.author === undefined ? null : node.author?.username === viewer,
    error: null,
  }
}

/**
 * What the query's answer says about each merge request of `refs`: its node, or why it could not be read. GitLab
 * answers a missing project, or one the viewer cannot see, with a null project, and a missing merge request with a
 * null node, both without an error. `viewer` is null when glab sent no sign-in. Null when the JSON holds no data.
 */
export function readMrsAnswer(
  json: string,
  refs: string[],
): { viewer: string | null; mrs: Record<string, { node: MrNode | null; error: string | null }> } | null {
  let answer: MrsAnswerJson
  try {
    answer = JSON.parse(json) as MrsAnswerJson
  } catch {
    return null
  }
  const data = answer.data
  if (!data || typeof data !== 'object') return null
  const repos = [...new Set(refs.map(ref => parseRef(ref).repo))]
  const mrs: Record<string, { node: MrNode | null; error: string | null }> = {}
  refs.forEach((ref, n) => {
    const { repo } = parseRef(ref)
    const node = data[repoAlias(repos.indexOf(repo))]?.[mrAlias(n)] ?? null
    const own = (answer.errors ?? []).find(e => e.path?.[0] === repoAlias(repos.indexOf(repo)))
    const words = own?.message?.trim() || `not found on GitLab, or no access to ${gitlabParts(repo).path}`
    mrs[ref] = { node, error: node ? null : words }
  })

  return { viewer: data.viewer?.username ?? null, mrs }
}

/** glab's answer when GitLab limits its requests, with how long to wait, as "retry after 1m30s". */
const LIMITED = /\bHTTP 429\b|rate limited|too many requests/i
const RETRY_AFTER = /retry after (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i
const UNREACHABLE =
  /error connecting to|dial tcp|no such host|connection refused|network is unreachable|TLS handshake|i\/o timeout|lookup .* failed/i

/** When a limit that says to wait ends, or null when glab gave no wait. */
function resetOf(stderr: string, at: number): number | null {
  const m = RETRY_AFTER.exec(stderr)
  if (!m || m[0].trim() === 'retry after') return null
  const [hours, minutes, seconds] = [m[1], m[2], m[3]].map(x => Number(x ?? 0)) as [number, number, number]

  return at + ((hours * 60 + minutes) * 60 + seconds) * 1000
}

/**
 * Why a whole glab run gave no merge requests, or null when its answer holds data. The limit and an unreachable host
 * come from glab's words; any other failure keeps glab's first line, without its "glab:" prefix. Each failure names
 * GitLab, so its notice does too.
 */
export function glabFailureOf(
  r: { exitCode: number; stdout: string; stderr: string },
  timedOutCode: number,
  at: number,
): PrFetchFailure | null {
  if (r.exitCode === timedOutCode) return { kind: 'timed-out', at, forge: 'gitlab' }
  if (/"data"\s*:\s*\{/.test(r.stdout)) return null
  if (LIMITED.test(r.stderr)) return { kind: 'limit', at, resetsAt: resetOf(r.stderr, at), forge: 'gitlab' }
  if (UNREACHABLE.test(r.stderr)) return { kind: 'unreachable', at, forge: 'gitlab' }
  const line = r.stderr
    .trim()
    .split('\n')[0]
    ?.replace(/^glab:\s*/, '')
    .trim()
  const text = line || (r.exitCode === 0 ? "GitLab's answer could not be read" : `glab exited with ${r.exitCode}`)

  return { kind: 'error', at, text, forge: 'gitlab' }
}

/** Whether glab's answer asks for a sign-in: GitLab refused its token with HTTP 401, or glab has none to send. */
export function glabAsksForSignIn(r: { exitCode: number; stderr: string }): boolean {
  return r.exitCode !== 0 && /\b401\b|unauthorized|glab auth login|not authenticated/i.test(r.stderr)
}
