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
export function prUrlOf(ref: string): string {
  const { repo, number } = splitRef(ref)
  if (forgeOfRef(ref) === 'github') return `https://github.com/${repo}/pull/${number}`
  const { host, path } = gitlabParts(repo)

  return `https://${host}/${path}/-/merge_requests/${number}`
}

/**
 * The page to open for a PR: its `url` when that is a web link with one of `schemes` and no credentials, else the page
 * its ref names. A summary from another machine can carry any text in `url`, such as a file path or a leading "-",
 * so a link that fails the check never reaches an opener. Empty when neither passes.
 */
export function prPageOf(
  url: string | undefined,
  ref: string,
  schemes: readonly string[] = ['https:', 'http:'],
): string {
  return [url ?? '', prUrlOf(ref)].map(text => webLinkOf(text, schemes)).find(Boolean) ?? ''
}

function webLinkOf(text: string, schemes: readonly string[]): string {
  try {
    const link = new URL(text)
    return schemes.includes(link.protocol) && !link.username && !link.password ? link.href : ''
  } catch {
    return ''
  }
}
