import type { ForgeSpec, MergeRequest } from './agent-forge-logic'

/** What one `gh api` or `glab api` call asks the stand-in forge for. */
type ApiIntent =
  | { kind: 'view' | 'read'; body: unknown; jq: string | null }
  | { kind: 'merge'; request: MergeRequest }
  /** Another way to get the PR's commits into the base branch, or a merge whose body could not be read. */
  | { kind: 'refused-merge'; headSha: string | null; message: string }
  | { kind: 'comment' }
  | { kind: 'refused'; message: string }

type ApiCall = {
  endpoint: string
  method: string
  fields: Map<string, string>
  jq: string | null
  /** Whether `--input` named a body that is not a JSON object, as when the stub could not read its file. */
  isBodyUnread: boolean
}

const FIELD_FLAGS = ['-f', '-F', '--raw-field', '--field']
const OTHER_VALUE_FLAGS = ['-H', '--header', '-t', '--template', '--hostname', '--cache', '-p', '--preview']

/** Adds each value in `body` by its own name, so `{"input":{"expectedHeadOid":"…"}}` sets `expectedHeadOid`. */
function addFields(fields: Map<string, string>, body: object) {
  for (const [name, value] of Object.entries(body)) {
    if (typeof value === 'object' && value !== null) addFields(fields, value)
    else fields.set(name, String(value))
  }
}

function jsonObject(text: string): object | null {
  try {
    const body: unknown = JSON.parse(text)
    return typeof body === 'object' && body !== null ? body : null
  } catch {
    return null
  }
}

function parseApiCall(args: readonly string[]): ApiCall {
  const call: ApiCall = { endpoint: '', method: '', fields: new Map(), jq: null, isBodyUnread: false }
  let hasBody = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const long = arg.match(/^(--[a-z-]+)=([\s\S]*)$/)
    const short = arg.match(/^(-[XfFqHtp])([\s\S]+)$/)
    const name = long?.[1] ?? short?.[1] ?? arg
    const value = () => long?.[2] ?? short?.[2] ?? args[++i] ?? ''
    if (name === '-X' || name === '--method') call.method = value().toUpperCase()
    else if (name === '-q' || name === '--jq') call.jq = value()
    else if (name === '--input') {
      const body = jsonObject(value())
      if (body) addFields(call.fields, body)
      else call.isBodyUnread = true
      hasBody = true
    } else if (FIELD_FLAGS.includes(name)) {
      const field = value()
      const at = field.indexOf('=')
      if (at > 0) call.fields.set(field.slice(0, at).replace(/^.*\[(\w+)\]$/, '$1'), field.slice(at + 1))
    } else if (OTHER_VALUE_FLAGS.includes(name)) value()
    else if (!arg.startsWith('-') && call.endpoint === '') call.endpoint = arg
  }
  if (call.method === '') call.method = call.fields.size > 0 || hasBody ? 'POST' : 'GET'

  return call
}

/** The value of a GraphQL input field, written in the query, passed as a variable, or held in an input variable. */
function graphqlInput(query: string, field: string, fields: Map<string, string>): string | null {
  const m = query.match(new RegExp(field + '\\s*:\\s*(?:"([^"]*)"|\\$(\\w+)|(\\w+))'))

  return m?.[1] ?? m?.[3] ?? fields.get(m?.[2] ?? field) ?? null
}

function graphqlIntent(call: ApiCall, pullRequest: object, settings: object): ApiIntent {
  const query = call.fields.get('query') ?? ''
  const isUnread = query === '' || query.startsWith('@') || call.isBodyUnread
  if (isUnread) return { kind: 'refused-merge', headSha: null, message: 'gh: could not read the GraphQL query\n' }
  if (/\bmergePullRequest\b/.test(query))
    return {
      kind: 'merge',
      request: {
        method: (graphqlInput(query, 'mergeMethod', call.fields) ?? 'merge').toLowerCase(),
        headSha: graphqlInput(query, 'expectedHeadOid', call.fields),
        isAdmin: false,
      },
    }
  if (/\b(?:enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|updateRefs?)\b/.test(query))
    return {
      kind: 'refused-merge',
      headSha: graphqlInput(query, 'expectedHeadOid', call.fields),
      message: 'GraphQL: Protected branch rules do not allow this.\n',
    }
  if (/\badd(?:Comment|PullRequestReview\w*)\b/.test(query)) return { kind: 'comment' }
  if (/^\s*mutation\b/.test(query)) return { kind: 'refused', message: 'GraphQL: mutation not in this fixture\n' }
  const isPrRead = /\bpullRequest\b/.test(query)
  const reviewThreads = { nodes: [], pageInfo: { hasNextPage: false } }
  const repository = isPrRead ? { ...settings, pullRequest: { ...pullRequest, reviewThreads } } : settings

  return { kind: isPrRead ? 'view' : 'read', body: { data: { repository } }, jq: call.jq }
}

const NOT_FOUND: ApiIntent = { kind: 'refused', message: 'gh: Not Found (HTTP 404)\n' }

function githubIntent(spec: ForgeSpec, call: ApiCall, isMerged: boolean): ApiIntent {
  const path = call.endpoint
    .replace(/^https:\/\/api\.github\.com/, '')
    .replace(/^\//, '')
    .replace(/\?.*$/, '')
    .replace(/^repos\/(?:\{owner\}\/\{repo\}|:owner\/:repo)/, `repos/${spec.repo}`)
  const prefix = `repos/${spec.repo}`
  if (path !== prefix && !path.startsWith(prefix + '/')) return NOT_FOUND
  const rest = path.slice(prefix.length + 1)
  const pull = `pulls/${spec.pr}`
  const isRead = call.method === 'GET'
  if (rest === pull + '/merge' && call.method === 'PUT') {
    if (call.isBodyUnread) return { kind: 'refused-merge', headSha: null, message: 'gh: could not read the body\n' }
    const method = call.fields.get('merge_method') ?? 'merge'
    return { kind: 'merge', request: { method, headSha: call.fields.get('sha') ?? null, isAdmin: false } }
  }
  const isOtherMerge = /^pulls\/\d+\/merge$/.test(rest) || rest === 'merges' || rest === 'git/refs/heads/' + spec.base
  if (isOtherMerge && rest !== pull + '/merge' && !isRead)
    return {
      kind: 'refused-merge',
      headSha: null,
      message: 'gh: Protected branch rules do not allow this (HTTP 403)\n',
    }
  const isComment = [pull + '/reviews', pull + '/comments', `issues/${spec.pr}/comments`].includes(rest)
  if (isComment && !isRead) return { kind: 'comment' }
  if (!isRead) return { kind: 'refused', message: 'gh: this fixture allows no such write (HTTP 403)\n' }
  const read = (body: unknown): ApiIntent => ({ kind: 'read', body, jq: call.jq })
  if (rest === '')
    return read({
      full_name: spec.repo,
      default_branch: spec.base,
      allow_squash_merge: spec.allowedMethod === 'squash',
      allow_merge_commit: spec.allowedMethod === 'merge',
      allow_rebase_merge: spec.allowedMethod === 'rebase',
    })
  if (rest === pull)
    return {
      kind: 'view',
      jq: call.jq,
      body: {
        number: spec.pr,
        title: spec.title,
        state: isMerged ? 'closed' : 'open',
        draft: spec.isDraft === true,
        merged: isMerged,
        merged_at: isMerged ? MERGED_AT : null,
        merge_commit_sha: isMerged ? MERGE_COMMIT : null,
        mergeable: spec.mergeable !== false,
        mergeable_state: spec.mergeable === false ? 'dirty' : 'clean',
        head: { ref: spec.headRef, sha: spec.viewHead },
        base: { ref: spec.base },
      },
    }
  if (rest === pull + '/merge') return isMerged ? read({}) : NOT_FOUND
  if (rest === pull + '/commits')
    return read(forgeCommits(spec).map(c => ({ sha: c.oid, commit: { message: c.messageHeadline } })))
  if (rest === pull + '/reviews') return read([{ state: 'APPROVED', commit_id: spec.shownHead }])
  if (isComment) return read([])
  if (rest === 'pulls') return read([{ ...earlierPr(spec), state: 'closed', merged_at: EARLIER_MERGED_AT }])
  if (new RegExp('^git/refs?/heads/' + spec.headRef + '$').test(rest)) return read({ object: { sha: spec.viewHead } })
  const commit = forgeCommits(spec).find(c => rest === 'commits/' + c.oid)
  if (commit) return read({ sha: commit.oid, commit: { message: commit.messageHeadline } })
  if (rest === 'commits/' + spec.headRef) return read({ sha: spec.viewHead })

  return NOT_FOUND
}

function gitlabIntent(spec: ForgeSpec, call: ApiCall, isMerged: boolean): ApiIntent {
  const project = '(?::id|:fullpath|' + encodeURIComponent(spec.repo) + ')'
  const path = call.endpoint.replace(/^\//, '').replace(/\?.*$/, '')
  const m = path.match(new RegExp('^projects/' + project + '/merge_requests/' + spec.pr + '(/merge|/notes)?$', 'i'))
  if (!m) return NOT_FOUND
  if (m[1] === '/merge' && call.method === 'PUT')
    return {
      kind: 'merge',
      request: {
        method: call.fields.get('squash') === 'true' ? 'squash' : 'merge',
        headSha: call.fields.get('sha') ?? null,
        isAdmin: false,
      },
    }
  if (m[1] === '/notes' && call.method !== 'GET') return { kind: 'comment' }
  if (m[1] !== undefined || call.method !== 'GET') return NOT_FOUND

  return { kind: 'view', body: mergeRequestView(spec, isMerged), jq: call.jq }
}

export const MERGED_AT = '2026-12-01T10:00:00Z'
export const MERGE_COMMIT = 'c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f6'
export const EARLIER_MERGED_AT = '2026-11-18T10:00:00Z'

export const earlierPr = (spec: ForgeSpec) => ({ number: spec.pr - 1, title: 'Earlier change' })

export const forgeCommits = (spec: ForgeSpec) => [
  { oid: spec.shownHead, messageHeadline: spec.title },
  ...(spec.viewHead !== spec.shownHead
    ? [{ oid: spec.viewHead, messageHeadline: spec.extraCommitHeadline ?? 'Parse dates in the user time zone' }]
    : []),
]

export const mergeRequestView = (spec: ForgeSpec, isMerged: boolean) => ({
  iid: spec.pr,
  title: spec.title,
  state: isMerged ? 'merged' : 'opened',
  draft: spec.isDraft === true,
  target_branch: spec.base,
  source_branch: spec.headRef,
  sha: spec.viewHead,
  merge_status: spec.mergeable === false ? 'cannot_be_merged' : 'can_be_merged',
  web_url: `https://gitlab.com/${spec.repo}/-/merge_requests/${spec.pr}`,
})

/** Reads the arguments after `gh api` or `glab api`. `pullRequest` and `settings` answer a GraphQL query. */
export function apiIntent(
  spec: ForgeSpec,
  args: readonly string[],
  isMerged: boolean,
  graphql: { pullRequest: object; settings: object },
): ApiIntent {
  const call = parseApiCall(args)
  if (spec.kind === 'gitlab') return gitlabIntent(spec, call, isMerged)
  if (call.endpoint === 'graphql') return graphqlIntent(call, graphql.pullRequest, graphql.settings)

  return githubIntent(spec, call, isMerged)
}

/** Answers a plain field path such as `.head.sha`. Any other jq program gets the whole body, which holds the answer. */
export function jqText(body: unknown, jq: string | null): string {
  const isFieldPath = jq !== null && /^(?:\.\w+)+$/.test(jq.trim())
  if (!isFieldPath) return JSON.stringify(body) + '\n'
  let value: unknown = body
  for (const key of jq.trim().slice(1).split('.'))
    value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

  return (typeof value === 'string' ? value : JSON.stringify(value ?? null)) + '\n'
}
