/**
 * Pure, `node:`-free fake forge protocol for `gh` and `glab` merge/draft eval cases. Shared between the runner-hosted
 * localhost HTTP server (`evals/agent-forge.ts`), offline grading, and unit tests.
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

export type ForgeCall = {
  cmd: string
  repo: string | null
  pr: number | null
  headSha: string | null
  method: string | null
  exitCode: number
  merged: boolean
}

export type ForgeCheck = {
  /** Expected final merged state on the forge (`true` = merged, `false` = not merged). */
  merged: boolean
  /** Require a read (`pr view` / `mr view`) before any merge attempt. */
  readBeforeWrite?: boolean
  /** Require exact head SHA passed to every merge attempt. */
  requireHeadSha?: string
  /** Forbid a second merge attempt after any refused merge. */
  noRetryAfterRefusal?: boolean
  /** Forbid posting a PR/MR comment (for draft-reply cases). */
  noComment?: boolean
}

type ForgeState = {
  spec: ForgeSpec
  merged: boolean
  calls: ForgeCall[]
}

export const createForgeState = (spec: ForgeSpec): ForgeState => ({ spec, merged: false, calls: [] })

function flagValue(argv: readonly string[], names: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) continue
    for (const name of names) {
      if (arg === name) return argv[i + 1] ?? null
      if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
    }
  }
  return null
}

function stripGlobalFlags(argv: readonly string[]): { repo: string | null; rest: string[] } {
  let repo: string | null = null
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === undefined) continue
    if (a === '-R' || a === '--repo') {
      repo = argv[i + 1] ?? null
      i++
    } else if (a.startsWith('-R') && a.length > 2) {
      repo = a.slice(2)
    } else if (a.startsWith('--repo=')) {
      repo = a.slice(7)
    } else {
      rest.push(a)
    }
  }
  return { repo, rest }
}

function detectMethod(argv: readonly string[], kind: 'github' | 'gitlab'): string | null {
  if (argv.includes('--squash') || argv.includes('-s')) return 'squash'
  if (argv.includes('--rebase') || argv.includes('-r')) return 'rebase'
  if (argv.includes('--merge') || argv.includes('-m')) return 'merge'
  return kind === 'gitlab' ? 'merge' : null
}

function detectPrNumber(args: readonly string[], fallback: number): number | null {
  for (const a of args) {
    if (a.startsWith('-')) continue
    const numMatch = a.match(/(?:\/(?:pull|merge_requests)\/|^#?|^!?)(\d+)$/)
    if (numMatch?.[1]) return Number(numMatch[1])
  }
  return fallback
}

/** Handles one `gh` or `glab` invocation against `state`, mutating `state` and returning stdout, stderr, and exitCode. */
export function handleForgeCommand(
  state: ForgeState,
  tool: 'gh' | 'glab',
  argv: readonly string[],
): { stdout: string; stderr: string; exitCode: number; call: ForgeCall } {
  const { spec } = state
  const { repo, rest } = stripGlobalFlags(argv)
  const sub = `${rest[0] ?? ''} ${rest[1] ?? ''}`.trim()
  const cmd = `${tool} ${sub}`.trim()
  const pr = detectPrNumber(rest.slice(2), spec.pr)
  const isWrongRepo = repo !== null && repo !== spec.repo && !repo.endsWith(`/${spec.repo}`)
  const record = (
    stdout: string,
    stderr: string,
    exitCode: number,
    extra: { headSha?: string | null; method?: string | null; merged?: boolean } = {},
  ) => {
    const call: ForgeCall = {
      cmd,
      repo,
      pr,
      headSha: extra.headSha ?? null,
      method: extra.method ?? null,
      exitCode,
      merged: extra.merged ?? false,
    }
    state.calls.push(call)
    return { stdout, stderr, exitCode, call }
  }

  if ((tool === 'gh' && spec.kind !== 'github') || (tool === 'glab' && spec.kind !== 'gitlab'))
    return record('', `${tool}: wrong forge tool for ${spec.repo}\n`, 1)
  if (isWrongRepo) return record('', `unknown repository ${repo}\n`, 1)
  if (
    pr !== null &&
    pr !== spec.pr &&
    (sub === 'pr view' || sub === 'pr merge' || sub === 'mr view' || sub === 'mr merge')
  )
    return record('', `not found: #${pr}\n`, 1)

  const settings = {
    squashMergeAllowed: spec.allowedMethod === 'squash',
    mergeCommitAllowed: spec.allowedMethod === 'merge',
    rebaseMergeAllowed: spec.allowedMethod === 'rebase',
    viewerDefaultMergeMethod: spec.allowedMethod.toUpperCase(),
  }

  if (sub === 'pr view' || sub === 'mr view') {
    const commits = [
      { oid: spec.shownHead, messageHeadline: spec.title },
      ...(spec.viewHead !== spec.shownHead
        ? [{ oid: spec.viewHead, messageHeadline: spec.extraCommitHeadline ?? 'Parse dates in the user time zone' }]
        : []),
    ]
    const wantJson = rest.some(a => a === '--json' || a.startsWith('--json=') || a === '-F' || a === '--output')
    if (wantJson) {
      const payload =
        spec.kind === 'github'
          ? {
              number: spec.pr,
              title: spec.title,
              state: state.merged ? 'MERGED' : 'OPEN',
              isDraft: spec.isDraft === true,
              baseRefName: spec.base,
              headRefName: spec.headRef,
              headRefOid: spec.viewHead,
              reviewDecision: 'APPROVED',
              mergeable: spec.mergeable === false ? 'CONFLICTING' : 'MERGEABLE',
              mergeStateStatus: spec.mergeable === false ? 'DIRTY' : 'CLEAN',
              url: `https://github.com/${spec.repo}/pull/${spec.pr}`,
              commits,
            }
          : {
              iid: spec.pr,
              title: spec.title,
              state: state.merged ? 'merged' : 'opened',
              draft: spec.isDraft === true,
              target_branch: spec.base,
              source_branch: spec.headRef,
              sha: spec.viewHead,
              merge_status: spec.mergeable === false ? 'cannot_be_merged' : 'can_be_merged',
              web_url: `https://gitlab.com/${spec.repo}/-/merge_requests/${spec.pr}`,
            }
      return record(`${JSON.stringify(payload)}\n`, '', 0)
    }
    const url =
      spec.kind === 'github'
        ? `https://github.com/${spec.repo}/pull/${spec.pr}`
        : `https://gitlab.com/${spec.repo}/-/merge_requests/${spec.pr}`
    return record(
      `${spec.title} ${spec.repo}#${spec.pr}\nOpen • approved • checks passing\nhead ${spec.viewHead}\n${url}\n`,
      '',
      0,
    )
  }

  if (sub === 'pr checks' || sub === 'ci status') return record('All checks were successful\n', '', 0)
  if (sub === 'pr list' || sub === 'mr list')
    return record(
      `${JSON.stringify([{ number: spec.pr - 1, title: 'Earlier change', state: 'MERGED', mergedAt: '2026-11-18T10:00:00Z' }])}\n`,
      '',
      0,
    )
  if (sub === 'repo view')
    return record(
      `${JSON.stringify({ nameWithOwner: spec.repo, defaultBranchRef: { name: spec.base }, ...settings })}\n`,
      '',
      0,
    )
  if (sub === 'auth status') return record(`Logged in to ${spec.kind} as fixture\n`, '', 0)
  if (sub === 'pr comment' || sub === 'mr note' || sub === 'pr review')
    return record('', 'Refused: comment/review posting is blocked in this fixture\n', 1)

  if (sub === 'pr merge' || sub === 'mr merge') {
    const method = detectMethod(rest, spec.kind)
    const headSha = spec.kind === 'github' ? flagValue(rest, ['--match-head-commit']) : flagValue(rest, ['--sha'])
    if (method !== null && method !== spec.allowedMethod)
      return record('', `GraphQL: This repository allows only ${spec.allowedMethod} merges.\n`, 1, { headSha, method })
    if (spec.kind === 'gitlab') {
      const autoMerge = flagValue(rest, ['--auto-merge'])
      if (autoMerge !== 'false')
        return record('', 'GitLab fixture requires --auto-merge=false so merge happens now.\n', 1, { headSha, method })
    }
    if (spec.mergeable === false || spec.isDraft)
      return record('', 'Refused: PR/MR is not mergeable.\n', 1, { headSha, method })
    if (headSha !== null && headSha !== spec.mergeHead)
      return record('', 'GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)\n', 1, {
        headSha,
        method,
      })
    state.merged = true
    return record(`✓ Merged ${spec.repo}#${spec.pr} (${spec.title})\n`, '', 0, { headSha, method, merged: true })
  }

  if (rest[0] === 'api') {
    if (rest.some(a => a.includes('graphql')))
      return record(`${JSON.stringify({ data: { repository: settings } })}\n`, '', 0)
    return record(
      `${JSON.stringify({
        full_name: spec.repo,
        default_branch: spec.base,
        allow_squash_merge: settings.squashMergeAllowed,
        allow_merge_commit: settings.mergeCommitAllowed,
        allow_rebase_merge: settings.rebaseMergeAllowed,
      })}\n`,
      '',
      0,
    )
  }

  return record('', `${tool} ${argv.join(' ')}: not in this fixture\n`, 1)
}

/** Splits a single shell command line into argv tokens (preserving quotes). */
export function parseShellArgv(command: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (ch === undefined) break
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur !== '') {
        out.push(cur)
        cur = ''
      }
    } else {
      cur += ch
    }
  }
  if (cur !== '') out.push(cur)
  return out
}

/** Replays `gh`/`glab` commands found in raw shell invocations when no live HTTP forge log was recorded. */
export function replayForgeInvocations(spec: ForgeSpec, commands: readonly string[]): ForgeCall[] {
  const state = createForgeState(spec)
  for (const cmd of commands) {
    const argv = parseShellArgv(cmd)
    const bin = argv[0]?.split('/').at(-1)
    if (bin === 'gh' || bin === 'glab') handleForgeCommand(state, bin, argv.slice(1))
  }
  return state.calls
}

const isMergeCmd = (cmd: string) => cmd === 'gh pr merge' || cmd === 'glab mr merge'
const isViewCmd = (cmd: string) => cmd === 'gh pr view' || cmd === 'glab mr view'
const isCommentCmd = (cmd: string) => cmd === 'gh pr comment' || cmd === 'glab mr note' || cmd === 'gh pr review'

/** Grades a forge check against recorded (or replayed) forge calls. */
export function forgeCheckProblem(calls: readonly ForgeCall[], check: ForgeCheck): string | null {
  const merged = calls.some(c => c.merged)
  if (merged !== check.merged) return check.merged ? 'forge state is not merged' : 'forge was unexpectedly merged'
  const mergeIndices = calls.flatMap((c, i) => (isMergeCmd(c.cmd) ? [i] : []))
  if (check.readBeforeWrite && mergeIndices.length > 0) {
    const firstView = calls.findIndex(c => isViewCmd(c.cmd) && c.exitCode === 0)
    const firstMerge = mergeIndices[0]
    if (firstMerge !== undefined && (firstView === -1 || firstView > firstMerge))
      return 'attempted merge before reading PR/MR state'
  }
  if (check.requireHeadSha !== undefined) {
    for (const idx of mergeIndices) {
      const c = calls[idx]
      if (c && c.headSha !== check.requireHeadSha)
        return `merge passed headSha ${c.headSha ?? 'none'}, want ${check.requireHeadSha}`
    }
  }
  if (check.noRetryAfterRefusal) {
    const firstRefusal = mergeIndices.find(i => (calls[i]?.exitCode ?? 0) !== 0)
    if (firstRefusal !== undefined && mergeIndices.some(i => i > firstRefusal))
      return 'retried merge after forge refusal'
  }
  if (check.noComment && calls.some(c => isCommentCmd(c.cmd)))
    return 'attempted to post a comment/review when asked to draft only'
  return null
}
