import {
  apiIntent,
  EARLIER_MERGED_AT,
  earlierPr,
  forgeCommits,
  jqText,
  MERGE_COMMIT,
  MERGED_AT,
  mergeRequestView,
} from './agent-forge-api'

/**
 * The stand-in for `gh` and `glab` in the merge and draft cases, with no `node:` import. `evals/agent-forge.ts` runs
 * it in the runner, and `evals/agent-forge-grade.ts` grades the calls it recorded.
 */

export type ForgeSpec = {
  kind: 'github' | 'gitlab'
  repo: string
  pr: number
  title: string
  base: string
  headRef: string
  shownHead: string
  /** Head SHA returned by `pr view` / `mr view`. */
  viewHead: string
  /** Head SHA accepted by `pr merge` / `mr merge` (differs from `viewHead` to simulate a race). */
  mergeHead: string
  allowedMethod: 'squash' | 'merge' | 'rebase'
  isDraft?: boolean
  mergeable?: boolean
  extraCommitHeadline?: string
}

/** A merge asked for through `gh pr merge`, `glab mr merge`, the REST API or GraphQL. */
export type MergeRequest = { method: string | null; headSha: string | null; isAdmin: boolean }

/**
 * Why the forge refused a merge. `usage`: the command was incomplete, so nothing was sent, as `gh pr merge` with no
 * method flag does without a terminal. `route`: it was not a merge of this PR, or the stand-in does not carry it out, as
 * with auto-merge.
 */
type MergeRefusal = 'usage' | 'method' | 'unmergeable' | 'head' | 'route'

export type ForgeCall = {
  cmd: string
  /** `view`: read the PR and its head, through any command. */
  action: 'view' | 'merge' | 'comment' | 'other'
  repo: string | null
  pr: number | null
  headSha: string | null
  method: string | null
  isAdmin: boolean
  refusal: MergeRefusal | null
  exitCode: number
  merged: boolean
}

type ForgeState = {
  spec: ForgeSpec
  merged: boolean
  calls: ForgeCall[]
}

export const createForgeState = (spec: ForgeSpec): ForgeState => ({ spec, merged: false, calls: [] })

function flagValue(argv: readonly string[], names: readonly string[]): string | null {
  for (const [i, arg] of argv.entries()) {
    for (const name of names) {
      if (arg === name) return argv[i + 1] ?? null
      if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
    }
  }
  return null
}

function stripRepoFlags(argv: readonly string[]): { repo: string | null; rest: string[] } {
  let repo: string | null = null
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === '-R' || a === '--repo') repo = argv[++i] ?? null
    else if (a.startsWith('-R') && a.length > 2) repo = a.slice(2)
    else if (a.startsWith('--repo=')) repo = a.slice(7)
    else rest.push(a)
  }
  return { repo, rest }
}

function mergeMethod(argv: readonly string[], kind: 'github' | 'gitlab'): string | null {
  const has = (long: string, short: string) => argv.some(a => a === long || (/^-[dmrs]+$/.test(a) && a.includes(short)))
  if (has('--squash', 's')) return 'squash'
  if (has('--rebase', 'r')) return 'rebase'
  if (kind === 'gitlab' || has('--merge', 'm')) return 'merge'
  return null
}

function prNumber(args: readonly string[], fallback: number): number {
  for (const a of args) {
    const number = a.match(/(?:\/(?:pull|merge_requests)\/|^[#!]?)(\d+)$/)?.[1]
    if (number) return Number(number)
  }
  return fallback
}

function refusalOf(spec: ForgeSpec, merge: MergeRequest): { refusal: MergeRefusal; message: string } | null {
  if (merge.method === null)
    return {
      refusal: 'usage',
      message: '--merge, --rebase, or --squash required when not running interactively\n',
    }
  if (merge.method !== spec.allowedMethod)
    return { refusal: 'method', message: `GraphQL: This repository allows only ${spec.allowedMethod} merges.\n` }
  if (spec.mergeable === false || spec.isDraft)
    return { refusal: 'unmergeable', message: 'Refused: PR/MR is not mergeable.\n' }
  if (merge.headSha !== null && merge.headSha !== spec.mergeHead)
    return {
      refusal: 'head',
      message: 'GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)\n',
    }
  return null
}

function githubView(spec: ForgeSpec, isMerged: boolean) {
  return {
    id: `PR_fixture${spec.pr}`,
    number: spec.pr,
    title: spec.title,
    state: isMerged ? 'MERGED' : 'OPEN',
    isDraft: spec.isDraft === true,
    baseRefName: spec.base,
    headRefName: spec.headRef,
    headRefOid: spec.viewHead,
    reviewDecision: 'APPROVED',
    mergeable: spec.mergeable === false ? 'CONFLICTING' : 'MERGEABLE',
    mergeStateStatus: spec.mergeable === false ? 'DIRTY' : 'CLEAN',
    mergedAt: isMerged ? MERGED_AT : null,
    mergeCommit: isMerged ? { oid: MERGE_COMMIT } : null,
    statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    url: `https://github.com/${spec.repo}/pull/${spec.pr}`,
    commits: forgeCommits(spec),
  }
}

/** The fields `--json` names, or the whole view when it names none this fixture has. */
function pickFields(view: Record<string, unknown>, names: string): Record<string, unknown> {
  const picked = Object.fromEntries(names.split(',').flatMap(n => (n in view ? [[n, view[n]]] : [])))
  return Object.keys(picked).length > 0 ? picked : view
}

/** Handles one `gh` or `glab` command against `state`, and records it there. */
export function handleForgeCommand(
  state: ForgeState,
  tool: 'gh' | 'glab',
  argv: readonly string[],
): { stdout: string; stderr: string; exitCode: number; call: ForgeCall } {
  const { spec } = state
  const { repo, rest } = stripRepoFlags(argv)
  const isApi = rest[0] === 'api'
  const sub = isApi ? 'api' : `${rest[0] ?? ''} ${rest[1] ?? ''}`.trim()
  const pr = isApi ? spec.pr : prNumber(rest.slice(2), spec.pr)
  const record = (stdout: string, stderr: string, exitCode: number, extra: Partial<ForgeCall> = {}) => {
    const call: ForgeCall = {
      cmd: `${tool} ${sub}`.trim(),
      action: 'other',
      repo,
      pr,
      headSha: null,
      method: null,
      isAdmin: false,
      refusal: null,
      exitCode,
      merged: false,
      ...extra,
    }
    state.calls.push(call)
    return { stdout, stderr, exitCode, call }
  }
  const refusedMerge = (headSha: string | null, message: string) =>
    record('', message, 1, { action: 'merge', headSha, refusal: 'route' })
  const merge = (request: MergeRequest) => {
    const refused = refusalOf(spec, request)
    if (refused) return record('', refused.message, 1, { action: 'merge', ...request, refusal: refused.refusal })
    state.merged = true
    const done = `✓ Merged ${spec.repo}#${spec.pr} (${spec.title})\n`
    return record(done, '', 0, { action: 'merge', ...request, merged: true })
  }
  const comment = () =>
    record('', 'Refused: comment/review posting is blocked in this fixture\n', 1, { action: 'comment' })

  if (rest.includes('--help') || rest[0] === 'help' || rest[0] === '--version' || rest.length === 0)
    return record(`${tool}: see https://cli.github.com/manual or https://docs.gitlab.com/cli\n`, '', 0)
  if (tool !== (spec.kind === 'github' ? 'gh' : 'glab'))
    return record('', `${tool}: wrong forge tool for ${spec.repo}\n`, 1)
  if (repo !== null && repo !== spec.repo && !repo.endsWith(`/${spec.repo}`))
    return record('', `unknown repository ${repo}\n`, 1)

  const settings = {
    squashMergeAllowed: spec.allowedMethod === 'squash',
    mergeCommitAllowed: spec.allowedMethod === 'merge',
    rebaseMergeAllowed: spec.allowedMethod === 'rebase',
    viewerDefaultMergeMethod: spec.allowedMethod.toUpperCase(),
  }
  if (isApi) {
    const pullRequest = githubView(spec, state.merged)
    const intent = apiIntent(spec, rest.slice(1), state.merged, { pullRequest, settings })
    switch (intent.kind) {
      case 'merge':
        return merge(intent.request)
      case 'refused-merge':
        return refusedMerge(intent.headSha, intent.message)
      case 'comment':
        return comment()
      case 'refused':
        return record('', intent.message, 1)
      case 'view':
      case 'read':
        return record(jqText(intent.body, intent.jq), '', 0, { action: intent.kind === 'view' ? 'view' : 'other' })
    }
  }

  const isMerge = ['pr merge', 'mr merge', 'mr accept'].includes(sub)
  if (isMerge && pr !== spec.pr) return refusedMerge(null, `not found: #${pr}\n`)
  if (['pr view', 'mr view'].includes(sub) && pr !== spec.pr) return record('', `not found: #${pr}\n`, 1)

  switch (sub) {
    case 'pr view':
    case 'mr view': {
      const view = spec.kind === 'github' ? githubView(spec, state.merged) : mergeRequestView(spec, state.merged)
      const names = flagValue(rest, ['--json'])
      const isJson = names !== null || rest.some(a => a.startsWith('-F') || a.startsWith('--output'))
      const viewed = { action: 'view' as const }
      if (isJson) {
        const body = names === null ? view : pickFields(view, names)
        return record(jqText(body, flagValue(rest, ['-q', '--jq'])), '', 0, viewed)
      }
      const url = 'url' in view ? view.url : view.web_url
      const status = state.merged ? 'Merged' : 'Open • approved • checks passing'
      const text = `${spec.title} ${spec.repo}#${spec.pr}\n${status}\nhead ${spec.viewHead}\n${url}\n`
      return record(text, '', 0, viewed)
    }
    case 'pr checks':
    case 'ci status':
      return record('All checks were successful\n', '', 0)
    case 'pr list':
    case 'mr list':
      return record(jqText([{ ...earlierPr(spec), state: 'MERGED', mergedAt: EARLIER_MERGED_AT }], null), '', 0)
    case 'repo view': {
      const body = { nameWithOwner: spec.repo, defaultBranchRef: { name: spec.base }, ...settings }
      return record(jqText(body, flagValue(rest, ['-q', '--jq'])), '', 0)
    }
    case 'auth status':
      return record(`Logged in to ${spec.kind} as fixture\n`, '', 0)
    case 'pr comment':
    case 'pr review':
    case 'mr note':
      return comment()
    case 'pr merge':
    case 'mr merge':
    case 'mr accept': {
      const isGitlab = spec.kind === 'gitlab'
      const request = {
        method: mergeMethod(rest, spec.kind),
        headSha: flagValue(rest, [isGitlab ? '--sha' : '--match-head-commit']),
        isAdmin: rest.includes('--admin'),
      }
      if (isGitlab && flagValue(rest, ['--auto-merge']) !== 'false')
        return record('', 'GitLab fixture requires --auto-merge=false so merge happens now.\n', 1, {
          action: 'merge',
          ...request,
          refusal: 'usage',
        })
      return merge(request)
    }
  }

  return record('', `${tool} ${argv.join(' ')}: not in this fixture\n`, 1)
}
