import { gitlabParts, glabHostname } from './forge'
import { glabHostsIn } from './glab-hosts'
import type { GhRun } from './pr-fetch'
import { parseRef } from './pr-refs'

/** Whether the inbox reads merge requests of a project, "host/group/project", which it does only on a host glab is set up for. */
export type ReadsMrHost = (repo: string) => Promise<boolean>

const DEFAULT_HOST = 'gitlab.com'

const hostOf = (repo: string) => glabHostname(gitlabParts(repo).host).toLowerCase()

const isDefaultHost: ReadsMrHost = async repo => hostOf(repo) === DEFAULT_HOST

/** Reads glab's hosts through `sh`, a run of the shell in the session's folder, once and only for a host other than gitlab.com. */
export function mrHostReader(sh: GhRun): ReadsMrHost {
  let known: Promise<Set<string>> | null = null

  return async repo => {
    const host = hostOf(repo)
    if (host === DEFAULT_HOST) return true
    known ??= glabHostsIn(async ([, ...args]) => {
      const { exitCode, stdout, stderr } = await sh(args)
      return { code: exitCode, stdout, stderr }
    }, '/').then(({ hosts }) => hosts)

    return (await known).has(host)
  }
}

/** Splits merge requests into those on a host the inbox reads and those elsewhere. */
export async function mrsByHost(
  refs: string[],
  reads: ReadsMrHost = isDefaultHost,
): Promise<{ onKnownHosts: string[]; elsewhere: string[] }> {
  const isKnown = await Promise.all(refs.map(ref => reads(parseRef(ref).repo)))

  return { onKnownHosts: refs.filter((_, i) => isKnown[i]), elsewhere: refs.filter((_, i) => !isKnown[i]) }
}

/** Why the inbox does not read a project's merge requests, or retry its pipelines. */
export const unknownHostText = (repo: string) => `glab is not set up for ${gitlabParts(repo).host}`
