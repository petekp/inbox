import { gitlabParts, glabHostname } from './forge'
import { type GlabHosts, glabHostsIn } from './glab-hosts'
import type { GhRun } from './pr-fetch'
import { parseRef } from './pr-refs'

/**
 * Why the inbox does not read merge requests of a project, "host/group/project", or null when it does, which is only on
 * a host glab is set up for. `isUnsure` says glab's hosts could not be read, so the next fetch may read them.
 */
export type MrHostRefusal = (repo: string) => Promise<{ text: string; isUnsure: boolean } | null>

const DEFAULT_HOST = 'gitlab.com'

const hostOf = (repo: string) => glabHostname(gitlabParts(repo).host).toLowerCase()

function refusalOf(repo: string, known: GlabHosts | null) {
  const host = hostOf(repo)
  if (host === DEFAULT_HOST || known?.hosts.has(host)) return null

  return known?.isRead === false
    ? { text: "glab's hosts could not be read", isUnsure: true }
    : { text: `glab is not set up for ${gitlabParts(repo).host}`, isUnsure: false }
}

const onlyDefaultHost: MrHostRefusal = async repo => refusalOf(repo, null)

/** Reads glab's hosts through `sh`, a run of the shell in the session's folder, once and only for a host other than gitlab.com. */
export function mrHostReader(sh: GhRun): MrHostRefusal {
  let known: Promise<GlabHosts> | null = null

  return async repo => {
    if (hostOf(repo) === DEFAULT_HOST) return null
    known ??= glabHostsIn(async ([, ...args]) => {
      const { exitCode, stdout, stderr } = await sh(args)
      return { code: exitCode, stdout, stderr }
    }, '/')

    return refusalOf(repo, await known)
  }
}

/** Splits merge requests into those on a host the inbox reads and those it refuses, with why. */
export async function mrsByHost(refs: string[], refusal: MrHostRefusal = onlyDefaultHost) {
  const asked = await Promise.all(refs.map(async ref => ({ ref, why: await refusal(parseRef(ref).repo) })))

  return {
    onKnownHosts: asked.flatMap(({ ref, why }) => (why ? [] : [ref])),
    elsewhere: asked.flatMap(({ ref, why }) => (why ? [{ ref, ...why }] : [])),
  }
}
