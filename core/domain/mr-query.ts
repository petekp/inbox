import type { PrCheck, PrFetchFailure, PrThread, PrView } from '../../types'
import { gitlabParts } from './forge'
import { parseRef } from './pr-refs'

/**
 * How many merge requests one GraphQL query reads. GitLab refuses a query whose complexity passes 200 without a
 * sign-in, or 250 with one, and each merge request's fields cost about 77.
 */
export const MRS_PER_QUERY = 2

/**
 * What one merge request's node carries: its view fields, who wrote it, its newest commit's date, the jobs of its
 * head pipeline, and its discussions, each with its first and latest note.
 */
const MR_FIELDS = `fragment MrFields on MergeRequest {
  iid title webUrl draft state targetBranch conflicts detailedMergeStatus approvalsLeft diffHeadSha
  approvedBy { nodes { username } }
  author { username }
  commits(first: 1) { nodes { committedDate } }
  headPipeline { id jobs(first: 100, retried: false) { nodes {
    name status allowFailure startedAt finishedAt webPath
  } } }
  discussions(first: 100) { nodes {
    id resolvable resolved
    notes(first: 1) { count nodes { author { username } body url createdAt system position { filePath newLine oldLine diffRefs { headSha } } } }
    last: notes(last: 1) { nodes { author { username } body url createdAt } }
  } }
}`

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

type DiscussionNode = {
  id: string
  resolvable: boolean
  resolved: boolean
  notes: { count: number; nodes: NoteNode[] }
  last: { nodes: NoteNode[] }
}

type JobNode = {
  name: string | null
  status: string | null
  allowFailure: boolean
  startedAt: string | null
  finishedAt: string | null
  webPath: string | null
}

/** A merge request's node in the query's answer. */
type MrNode = {
  iid: string
  title?: string
  webUrl?: string | null
  draft?: boolean
  state?: string
  targetBranch?: string
  conflicts?: boolean
  detailedMergeStatus?: string | null
  approvalsLeft?: number | null
  diffHeadSha?: string | null
  approvedBy?: { nodes?: User[] } | null
  author?: User
  commits?: { nodes?: { committedDate?: string }[] } | null
  headPipeline?: { id: string; jobs?: { nodes?: JobNode[] } } | null
  discussions?: { nodes?: DiscussionNode[] } | null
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

/** The head pipeline's jobs as checks. A job's link is its log on `host`, and `run` its pipeline, which Re-run retries. */
function checksOf(node: MrNode, host: string): PrCheck[] {
  const run = pipelineNumber(node.headPipeline?.id)

  return (node.headPipeline?.jobs?.nodes ?? []).map(job => {
    const startedAt = msOf(job.startedAt)
    const finishedAt = msOf(job.finishedAt)
    return {
      name: job.name ?? 'job',
      bucket: bucket(job),
      url: job.webPath ? `https://${host}${job.webPath}` : null,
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

/** What GitLab's review state means in GitHub's words: changes requested, approvals still needed, or approved. */
function reviewDecisionOf(node: MrNode): string {
  if (node.detailedMergeStatus === 'REQUESTED_CHANGES') return 'CHANGES_REQUESTED'
  if ((node.approvalsLeft ?? 0) > 0) return 'REVIEW_REQUIRED'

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

/** A merge request's view from its node, as `readPrNode` reads a GitHub PR's. */
export function readMrNode(
  ref: string,
  node: MrNode,
  viewer: string | undefined,
): Omit<PrView, 'wasSeenOpen' | 'fetchedAt'> {
  const { host } = gitlabParts(parseRef(ref).repo)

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
    checks: checksOf(node, host),
    threads: threadsOf(node, viewer),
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
