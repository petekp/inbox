import type { GhRun } from './pr-fetch'

/**
 * Runs a command and never throws: a command still running at `timeoutMs` ends with code -2, and one that cannot
 * start, is killed or overflows its output ends with code -1. A runner that can tell also gives the `signal` that
 * ended the command, and the `errorCode` of a command that could not start or overflowed, such as `ENOENT`.
 */
export type Run = (
  args: string[],
  opts: { cwd: string; timeoutMs: number; env?: Record<string, string> },
) => Promise<{ code: number; stdout: string; stderr: string; signal?: string; errorCode?: string }>

/** Where a tool may be when the host's PATH does not name Homebrew's folders. */
const candidatesOf = (name: string) => [name, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]

export const GH_TIMEOUT_MS = 20_000

export const UNSTARTABLE_CODE = -1

export const TIMED_OUT_CODE = -2

const GIT_TIMEOUT_MS = 5000

/**
 * Where `folder` is in Git now. `branch` is null when git names none, as outside a repository or on a detached HEAD.
 * `repo` is the repository of the remote gh or glab would pick: `upstream`, then `github`, then `origin`, then any
 * other. It is "owner/name" on GitHub and "host/group/project" on GitLab. It is null when no remote is on GitHub or a
 * GitLab host the inbox can tell, and undefined when git could not list them.
 */
export type GitPlace = { branch: string | null; repo: string | null | undefined }

const REMOTE_ORDER = ['upstream', 'github', 'origin']

export async function gitPlaceIn(run: Run, folder: string): Promise<GitPlace> {
  const opts = { cwd: folder, timeoutMs: GIT_TIMEOUT_MS }
  const [branch, remotes] = await Promise.all([
    run(['git', 'branch', '--show-current'], opts),
    run(['git', 'remote', '-v'], opts),
  ])

  return {
    branch: branch.code === 0 ? branch.stdout.trim() || null : null,
    repo: remotes.code === 0 ? forgeRepoIn(remotes.stdout) : undefined,
  }
}

/** The repository of the first remote in `REMOTE_ORDER` that is on GitHub or GitLab, from `git remote -v`. */
function forgeRepoIn(listed: string): string | null {
  const onForge = listed.split('\n').flatMap(line => {
    const [name = '', url = ''] = line.split(/\s+/)
    const repo = githubRepoOf(url) ?? gitlabRepoOf(url)
    return repo ? [{ name, repo }] : []
  })
  const rank = (name: string) => (REMOTE_ORDER.includes(name) ? REMOTE_ORDER.indexOf(name) : REMOTE_ORDER.length)

  return onForge.toSorted((a, b) => rank(a.name) - rank(b.name))[0]?.repo ?? null
}

/** The forms of a GitHub remote's URL that git accepts: https, ssh and scp-like, each with or without ".git". */
const GITHUB_REMOTE =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/

/** "owner/name" of a GitHub remote's URL, or null for a remote elsewhere. */
export function githubRepoOf(url: string): string | null {
  return GITHUB_REMOTE.exec(url)?.[1] ?? null
}

/**
 * The forms of a remote's URL on another host: https with any port, ssh, whose port is not the web page's, and
 * scp-like, each with or without ".git". The path can hold several groups.
 */
const OTHER_REMOTE =
  /^(?:https?:\/\/(?:[^@/]+@)?([\w.-]+(?::\d+)?)\/|ssh:\/\/[^@/]+@([\w.-]+)(?::\d+)?\/|[^@/:]+@([\w.-]+):)((?:[\w.-]+\/)+[\w.-]+?)(?:\.git)?\/?$/

/** A host the inbox takes for GitLab: gitlab.com, or a self-managed host whose name says gitlab, as gitlab.example.com. */
const GITLAB_HOST = /(?:^|[.-])gitlab(?:[.-]|$)/i

/**
 * "host/group/project" of a GitLab remote's URL, or null for a remote elsewhere. A self-managed GitLab host whose name
 * does not say gitlab is not told apart here: glab finds the branch's merge request there.
 */
function gitlabRepoOf(url: string): string | null {
  const m = OTHER_REMOTE.exec(url)
  const host = m?.[1] ?? m?.[2] ?? m?.[3]

  return host && m?.[4] && GITLAB_HOST.test(host.replace(/:\d+$/, '')) ? `${host.toLowerCase()}/${m[4]}` : null
}

/**
 * Finds the first gh, or with `name` glab, that starts: `exec` ends with code -1 for a command it cannot start, and
 * one that timed out started. The one found is kept until `forget` is called; while none starts, each call looks
 * again, since the person may install it without restarting the host.
 */
export function ghFinder(
  exec: Run,
  name: 'gh' | 'glab' = 'gh',
): { find: () => Promise<string | null>; forget: () => void } {
  let found: string | null = null

  return {
    find: async () => {
      if (found) return found
      for (const candidate of candidatesOf(name)) {
        const r = await exec([candidate, '--version'], { cwd: '/', timeoutMs: 5000 })
        if (r.code !== UNSTARTABLE_CODE) {
          found = candidate
          return found
        }
      }

      return null
    },
    forget: () => {
      found = null
    },
  }
}

/**
 * Runs `bin`, gh or glab, in `cwd`. `onUnstartable` is called when a run ends with code -1, which also covers an
 * output overflow. A run that timed out started, so it does not call it.
 */
export function ghIn(exec: Run, bin: string, cwd: string, onUnstartable: () => void): GhRun {
  return async args => {
    const r = await exec([bin, ...args], { cwd: cwd || '/', timeoutMs: GH_TIMEOUT_MS })
    if (r.code === UNSTARTABLE_CODE) onUnstartable()

    return { exitCode: r.code, stdout: r.stdout, stderr: r.stderr }
  }
}
