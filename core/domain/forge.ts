/** Where a repository is hosted: GitHub, read through gh, or GitLab, read through glab. */
export type Forge = 'github' | 'gitlab'

/**
 * A repository's forge from its name. A GitHub repository is "owner/name". A GitLab project is "host/group/project",
 * with its host first and one or more groups, so it always has three or more parts.
 */
export function forgeOfRepo(repo: string): Forge {
  return repo.split('/').length > 2 ? 'gitlab' : 'github'
}

/** What joins a repository and a number in a ref: "owner/name#12" on GitHub, "host/group/project!12" on GitLab. */
const SEPARATORS: Record<Forge, string> = { github: '#', gitlab: '!' }

export function refOf(repo: string, number: string | number): string {
  return `${repo}${SEPARATORS[forgeOfRepo(repo)]}${number}`
}

export function forgeOfRef(ref: string): Forge {
  return ref.includes('!') ? 'gitlab' : 'github'
}

/** A ref's repository and number, split at its separator. */
export function splitRef(ref: string): { repo: string; number: string } {
  const at = ref.lastIndexOf(SEPARATORS[forgeOfRef(ref)])

  return at === -1 ? { repo: ref, number: '' } : { repo: ref.slice(0, at), number: ref.slice(at + 1) }
}

/** A PR's number as its forge writes it: "#12" on GitHub, "!12" on GitLab. */
export function prNumberText(ref: string, number: string | number = splitRef(ref).number): string {
  return `${SEPARATORS[forgeOfRef(ref)]}${number}`
}

/** "PR" on GitHub, "merge request" on GitLab. */
export function prNoun(ref: string): string {
  return forgeOfRef(ref) === 'gitlab' ? 'merge request' : 'PR'
}

/** A PR named as its forge names it: "PR #12" on GitHub, "merge request !12" on GitLab. */
export function prName(ref: string, number?: string | number): string {
  return `${prNoun(ref)} ${prNumberText(ref, number)}`
}

export function forgeName(forge: Forge): string {
  return forge === 'gitlab' ? 'GitLab' : 'GitHub'
}

/** The command line tool the inbox reads a forge through. */
export function cliName(forge: Forge): string {
  return forge === 'gitlab' ? 'glab' : 'gh'
}

/** A GitLab project's host and path: "gitlab.com" and "group/sub/project" for "gitlab.com/group/sub/project". */
export function gitlabParts(repo: string): { host: string; path: string } {
  const [host = '', ...path] = repo.split('/')

  return { host, path: path.join('/') }
}

/**
 * The host name glab is told with `--hostname`: the host without its port, since glab refuses a host name with a port and
 * reaches a port through the host's `api_host` in its config.
 */
export function glabHostname(host: string): string {
  return host.replace(/:\d+$/, '')
}

/** The address of a PR's own page. A ref keeps no scheme, so a GitLab link from a ref is https. */
function prUrlOf(ref: string): string {
  const { repo, number } = splitRef(ref)
  if (forgeOfRef(ref) === 'github') return `https://github.com/${repo}/pull/${number}`
  const { host, path } = gitlabParts(repo)

  return `https://${host}/${path}/-/merge_requests/${number}`
}

const WEB_SCHEMES: readonly string[] = ['https:', 'http:']

/**
 * The page to open for a PR: its `url` when `prLinkOf` takes it, else the page its ref names. Empty when neither is a
 * web link with one of `schemes`.
 */
export function prPageOf(url: string | null | undefined, ref: string, schemes = WEB_SCHEMES): string {
  return prLinkOf(url, ref, schemes) || prLinkOf(prUrlOf(ref), ref, schemes)
}

/**
 * `url` when it is a web page on the ref's own host, else empty. A forge's answer, or a summary from another machine,
 * can carry any text there, such as a file path. A ref from an SSH remote names no port, so its link may have any.
 */
export function prLinkOf(url: string | null | undefined, ref: string, schemes = WEB_SCHEMES): string {
  const link = webLinkOf(url, schemes)
  const own = webLinkOf(prUrlOf(ref), WEB_SCHEMES)
  if (!link || !own) return ''
  const { hostname, port } = new URL(own)
  const page = new URL(link)

  return page.hostname === hostname && (port === '' || page.port === port) ? page.href : ''
}

/**
 * The page to open for a check, else empty. A GitLab job runs on the merge request's own host. A GitHub check can link
 * the site of the service that ran it, so any web page counts there.
 */
export function checkLinkOf(url: string | null | undefined, ref: string): string {
  return forgeOfRef(ref) === 'gitlab' ? prLinkOf(url, ref) : webLinkOf(url, WEB_SCHEMES)
}

/** `url` when it is a link with one of `schemes` and no credentials, else empty. */
function webLinkOf(url: string | null | undefined, schemes: readonly string[]): string {
  try {
    const link = new URL(url ?? '')
    return schemes.includes(link.protocol) && !link.username && !link.password ? link.href : ''
  } catch {
    return ''
  }
}
