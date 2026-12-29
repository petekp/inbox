import { type GlabHosts, glabHostsIn, sshHostnameIn } from './glab-hosts'
import type { GhRun } from './pr-fetch'
import type { Place } from '../../types'
import { forgeOfRepo, gitlabParts } from './forge'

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

/** The agent waits on this read after a push, so it gives up sooner. */
const PUSHED_REMOTES_TIMEOUT_MS = 1000

/**
 * Where `folder` is in Git now. `branch` is null when git names none, as outside a repository or on a detached HEAD.
 * `repo` is the repository of the remote gh would pick, or when no remote is on GitHub, the one glab would: `upstream`,
 * then `github`, then `origin`, then any other. It is "owner/name" on GitHub and "host/group/project" on GitLab. It is
 * null when no remote is on GitHub or a GitLab host glab knows, and undefined when git could not list them.
 */
export type GitPlace = { branch: string | null; repo: string | null | undefined } & Pick<Place, 'remotePaths'>

const REMOTE_ORDER = ['upstream', 'github', 'origin']

export async function gitPlaceIn(run: Run, folder: string): Promise<GitPlace> {
  const opts = { cwd: folder, timeoutMs: GIT_TIMEOUT_MS }
  const [branch, remotes] = await Promise.all([
    run(['git', 'branch', '--show-current'], opts),
    run(['git', 'remote', '-v'], opts),
  ])

  const listed = remotes.code === 0 ? remotesIn(remotes.stdout) : null
  const isOnGithub = listed?.some(r => githubRepoOf(r.url)) ?? false
  const isOnOtherHost = (url: string) => {
    const host = otherHostOf(url)?.host
    return host !== undefined && host !== 'gitlab.com'
  }
  const needsGlabHosts = listed !== null && !isOnGithub && listed.some(r => isOnOtherHost(r.url))
  const gitlabHosts = needsGlabHosts ? await gitlabHostsFor(run, folder, listed) : DEFAULT_GLAB_HOSTS

  const paths = [...new Set((listed ?? []).flatMap(r => remotePathOf(r.url) ?? []))]
  const repo = listed ? forgeRepoIn(listed, gitlabHosts) : undefined
  const isRepoOnlyPath = paths.every(path => repo && pathOfRepo(repo) === path)

  return {
    branch: branch.code === 0 ? branch.stdout.trim() || null : null,
    repo,
    ...(isRepoOnlyPath ? {} : { remotePaths: paths }),
  }
}

const DEFAULT_GLAB_HOSTS: GlabHosts = { hosts: new Set(['gitlab.com']), ssh: new Map(), isRead: true }

/**
 * The GitLab hosts glab knows, with each SSH host of `remotes` that ssh's config points at one of them, as an alias for
 * a second account is. glab reads such a remote as on the host ssh connects to.
 */
async function gitlabHostsFor(run: Run, folder: string, remotes: { url: string }[]): Promise<GlabHosts> {
  const known = await glabHostsIn(run, folder)
  const isUnknownSsh = (r: { host: string; isSsh: boolean }) =>
    r.isSsh && !known.hosts.has(r.host) && !known.ssh.has(r.host)
  const aliases = new Set(remotes.flatMap(r => otherHostOf(r.url) ?? []).flatMap(r => (isUnknownSsh(r) ? r.host : [])))
  const resolved = await Promise.all(
    [...aliases].map(async alias => ({ alias, host: await sshHostnameIn(run, folder, alias) })),
  )
  for (const { alias, host } of resolved) if (host && known.hosts.has(host)) known.ssh.set(alias, host)

  return known
}

/**
 * The path of each repository that a remote of a folder names, as `remotePathOf` gives it. The folder is the one
 * `through` leads to, each from the one before, starting in `folder`. None when git finds no repository there.
 */
export async function remotePathsIn(run: Run, folder: string, through: string[]): Promise<string[]> {
  const options = through.flatMap(next => ['-C', next])
  const r = await run(['git', ...options, 'remote', '-v'], { cwd: folder, timeoutMs: PUSHED_REMOTES_TIMEOUT_MS })
  const listed = r.code === 0 ? remotesIn(r.stdout) : []

  return [...new Set(listed.flatMap(remote => remotePathOf(remote.url) ?? []))]
}

/** Each remote's name and URL, from `git remote -v`. */
function remotesIn(listed: string): { name: string; url: string }[] {
  return listed.split('\n').flatMap(line => {
    const [name = '', url = ''] = line.split(/\s+/)
    return name && url ? [{ name, url }] : []
  })
}

/**
 * The repository of the first remote in `REMOTE_ORDER` on GitHub, as gh picks, or else of the first on a GitLab host
 * glab knows, as glab picks.
 */
function forgeRepoIn(remotes: { name: string; url: string }[], gitlabHosts: GlabHosts): string | null {
  const rank = (name: string) => (REMOTE_ORDER.includes(name) ? REMOTE_ORDER.indexOf(name) : REMOTE_ORDER.length)
  const ranked = remotes.toSorted((a, b) => rank(a.name) - rank(b.name))
  const github = ranked.flatMap(r => githubRepoOf(r.url) ?? [])
  const gitlab = ranked.flatMap(r => gitlabRepoOf(r.url, gitlabHosts) ?? [])

  return github[0] ?? gitlab[0] ?? null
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
 * scp-like, each with or without ".git". The path can hold several groups. An https remote keeps its port, which its
 * web pages share.
 */
const OTHER_REMOTE =
  /^(?:https?:\/\/(?:[^@/]+@)?([\w.-]+(?::\d+)?)\/|ssh:\/\/[^@/]+@([\w.-]+)(?::\d+)?\/|[^@/:]+@([\w.-]+):)((?:[\w.-]+\/)+[\w.-]+?)(?:\.git)?\/?$/

/** A remote's host, lower case, and its project path, or null for a URL in no form `OTHER_REMOTE` reads. */
function otherHostOf(url: string): { host: string; path: string; isSsh: boolean } | null {
  const m = OTHER_REMOTE.exec(url)
  const host = m?.[1] ?? m?.[2] ?? m?.[3]

  return host && m?.[4] ? { host: host.toLowerCase(), path: m[4], isSsh: !m[1] } : null
}

/** A remote's URL on any host, an SSH alias included, with or without its user: git prints a push's URL without it. */
const REMOTE_PATH =
  /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?[\w.-]+(?::\d+)?\/|(?:[^@/:]+@)?[\w.-]+:)((?:[\w.-]+\/)+[\w.-]+?)(?:\.git)?\/?$/

/** The path of a remote's URL on any host, as "owner/name" in lower case, or null for a URL that is no remote's. */
export const remotePathOf = (url: string): string | null => REMOTE_PATH.exec(url)?.[1]?.toLowerCase() ?? null

/** A repository's path without its host, in lower case, to compare with `remotePathOf`, whose host can be an SSH alias. */
export const pathOfRepo = (repo: string): string =>
  (forgeOfRepo(repo) === 'gitlab' ? gitlabParts(repo).path : repo).toLowerCase()

/**
 * "host/group/project" of a remote's URL on a GitLab host glab knows, or null for a remote elsewhere. A remote on a
 * host's `ssh_host`, or on an SSH alias of the host, is on that host, as glab reads it.
 */
function gitlabRepoOf(url: string, known: GlabHosts): string | null {
  const remote = otherHostOf(url)
  if (!remote) return null
  const bare = remote.host.replace(/:\d+$/, '')
  const host = known.hosts.has(bare) ? remote.host : remote.isSsh ? known.ssh.get(bare) : undefined

  return host ? `${host}/${remote.path}` : null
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

/** Runs a local program, git or ls, in the session's folder. */
export type ProgramRun = (bin: 'git' | 'ls') => GhRun

/**
 * What a worktree's own Git folder holds while a rebase or a bisect is in progress, as git's prompt script reads it.
 * `rebase-apply` also marks a stopped `git am`, which leaves HEAD on its branch.
 */
const DETACHING_STATE = ['rebase-merge', 'rebase-apply', 'BISECT_LOG']

/** Whether a detached HEAD is one a rebase or a bisect in progress left. Null when git or ls could not tell. */
export async function isDetachedOnPurpose(program: ProgramRun): Promise<boolean | null> {
  const dir = await program('git')(['rev-parse', '--absolute-git-dir'])
  const gitDir = dir.exitCode === 0 ? dir.stdout.trim() : ''
  if (gitDir === '') return null
  const listed = await program('ls')(['-a', gitDir])
  if (listed.exitCode !== 0) return null
  const names = new Set(listed.stdout.split('\n').map(name => name.trim()))

  return DETACHING_STATE.some(name => names.has(name))
}
