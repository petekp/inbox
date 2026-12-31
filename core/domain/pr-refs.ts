import { type Forge, forgeOfRef, forgeOfRepo, gitlabParts, glabHostname, refOf, splitRef } from './forge'

const PR_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g

/** A GitLab merge request's link, on any host: its project path can hold several groups, as in "group/sub/project". */
const MR_URL = /https?:\/\/([\w.-]+(?::\d+)?)\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)/g

type Link = { at: number; end: number; ref: string; number: string }

/** Each GitHub PR link and GitLab merge request link in the text, in order. */
function prLinks(text: string): Link[] {
  const github = [...text.matchAll(PR_URL)].map(m => ({ m, ref: `${m[1]}#${m[2]}`, number: m[2] ?? '' }))
  const gitlab = [...text.matchAll(MR_URL)].map(m => ({ m, ref: `${m[1]}/${m[2]}!${m[3]}`, number: m[3] ?? '' }))

  return [...github, ...gitlab]
    .map(({ m, ref, number }) => ({ at: m.index, end: m.index + m[0].length, ref, number }))
    .toSorted((a, b) => a.at - b.at)
}

/** "owner/repo#123" for each GitHub PR link, and "host/group/project!123" for each GitLab merge request link, in order, without repeats. */
export function prRefs(text: string): string[] {
  return [...new Set(prLinks(text).map(l => l.ref))]
}

/** "#123" or "owner/repo#123", not part of a longer word or path, and not a number with a leading zero. */
const PR_MENTION = /(?<![\w./-])(?:([\w.-]+\/[\w.-]+))?#([1-9]\d*)\b/g

/** GitLab's "!123" or "group/sub/project!123", as GitLab writes a merge request. */
const MR_MENTION = /(?<![\w./!-])(?:((?:[\w.-]+\/)+[\w.-]+))?!([1-9]\d*)\b/g

/** A verb that makes the bare "#123" or "!123" after it a PR, as in "merge #12", "review !12" or "opened #12". */
const PR_VERB = [
  String.raw`merg(?:e|es|ed|ing)|review(?:s|ed|ing)?|approv(?:e|es|ed|ing)|land(?:s|ed|ing)?`,
  String.raw`open(?:s|ed|ing)?|creat(?:e|es|ed|ing)|push(?:es|ed|ing)?|updat(?:e|es|ed|ing)|clos(?:e|es|ed|ing)`,
].join('|')

/** Spaces, emphasis, an opening bracket or a colon between a PR word and its number, as in "PR **#12**" or "PRs: #12". */
const BEFORE_NUMBER = String.raw`[\s*_(\[:]*`

/**
 * A word that makes the bare number after it a PR: "PR #12" and "pull request #12" on GitHub, "MR !12", "merge request
 * !12" and also "PR !12" on GitLab, or a verb on either.
 */
const PR_WORD_BEFORE: Record<Forge, RegExp> = {
  github: new RegExp(String.raw`\b(?:prs?|pull requests?|${PR_VERB})${BEFORE_NUMBER}$`, 'i'),
  gitlab: new RegExp(String.raw`\b(?:prs?|mrs?|pull requests?|merge requests?|${PR_VERB})${BEFORE_NUMBER}$`, 'i'),
}

/** What joins the PRs of a list after its first, as in "#12, #13 and #14" or "**#12** and **#13**". */
const LIST_JOIN = /^[\s*_)\]]*,?[\s*_(\[]*(?:(?:and|or|then|&)[\s*_(\[]*)?$/i

/** What every link and mention of a PR holds, so a text without it needs no closer reading. */
const PR_SIGN = /[#!]|\/pull\/|\/merge_requests\//

type Mention = { at: number; end: number; ref: string | null; isBare: boolean; number: string; forge: Forge }

/**
 * The PRs the text names, in its order, without repeats: by a link, as "owner/repo#123" or "group/project!123", or
 * as "#123" or "!123". A GitHub PR is "#123" and a GitLab merge request "!123". A bare number names the one PR of
 * `known` on that forge with that number. Otherwise it names that number in `repo`, the session's repository, when
 * `repo` is on that forge, only after a PR word or in a list that follows one, since "#333" can be a color and
 * "Option #1" a choice. A number two of `known` share names neither, since the text does not say which repo, and a
 * bare number a link in the text also names is that link's PR. A GitLab path without its host takes the host of
 * `repo`, or of a PR of `known` in that project.
 */
export function namedPrs(text: string, known: string[], repo: string | null): string[] {
  return uniqueRefs(mentionedPrs(text, known, repo).map(m => m.ref))
}

/** The PRs `text` names outside its code and quoted lines by a link or with their repository, never by a bare number. */
export function qualifiedPrs(text: string, known: string[], repo: string | null): string[] {
  const named = mentionedPrs(proseOf(text), known, repo).filter(m => !m.isBare)

  return uniqueRefs(named.map(m => m.ref))
}

/**
 * Fenced code blocks, inline code and quoted lines. They hold code, output or pasted text, so a number in them is no
 * PR the reply names.
 */
const CODE_OR_QUOTE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))|`[^`\n]+`|^[ \t]*>[^\n]*$/gm

/** `text` with its code and quoted lines blanked, at the same length. */
export function proseOf(text: string): string {
  return text.replace(CODE_OR_QUOTE, match => ' '.repeat(match.length))
}

/**
 * The PRs a reply names: `links`, each PR link, in order, and `bare`, each bare "#123" or "!123" outside code and
 * quoted lines that `namedPrs` reads as a PR of `repo`, the session's repository, and that `known`, the PRs the session
 * tracks, does not hold already. A number one PR of `known` has is that PR, so it names nothing new. Otherwise it needs
 * a PR word before it, so "issue #12" names none, and "owner/repo#12" names none either, since the reply may mean an
 * issue.
 */
export function replyPrRefs(reply: string, repo: string | null, known: string[]): { links: string[]; bare: string[] } {
  const prose = proseOf(reply)
  const links = prRefs(reply)
  const isKnown = (ref: string) => [...known, ...links].some(k => k.toLowerCase() === ref.toLowerCase())
  const bare = repo ? mentionedPrs(prose, known, repo).filter(m => m.isBare && !isKnown(m.ref)) : []

  return { links, bare: uniqueRefs(bare.map(m => m.ref)) }
}

function uniqueRefs(refs: string[]): string[] {
  return [...new Map(refs.map(ref => [ref.toLowerCase(), ref])).values()]
}

function mentionedPrs(text: string, known: string[], repo: string | null): { ref: string; isBare: boolean }[] {
  if (!PR_SIGN.test(text)) return []
  const links: Mention[] = prLinks(text).map(l => ({ ...l, isBare: false, forge: forgeOfRef(l.ref) }))
  const linked = new Set(links.map(l => `${l.forge}:${l.number}`))
  const onForge = (forge: Forge) => known.filter(ref => forgeOfRef(ref) === forge)
  const tracked = (n: string, forge: Forge): string | null => {
    const [first, ...others] = onForge(forge).filter(ref => parseRef(ref).number === n)
    return first && others.length === 0 ? first : null
  }
  const github: Mention[] = [...text.matchAll(PR_MENTION)].map(m => ({
    at: m.index,
    end: m.index + m[0].length,
    ref: m[1] ? `${m[1]}#${m[2]}` : null,
    isBare: !m[1],
    number: m[2] ?? '',
    forge: 'github',
  }))
  const gitlab: Mention[] = [...text.matchAll(MR_MENTION)].map(m => {
    const project = m[1] ? gitlabProjectOf(m[1], known, repo) : null
    return {
      at: m.index,
      end: m.index + m[0].length,
      ref: project ? `${project}!${m[2]}` : null,
      isBare: !m[1],
      number: m[2] ?? '',
      forge: 'gitlab',
    }
  })
  const repoForge = repo ? forgeOfRepo(repo) : null
  let lastEnd = -1
  const named: { ref: string; isBare: boolean }[] = []
  for (const m of [...links, ...github, ...gitlab].toSorted((a, b) => a.at - b.at)) {
    const isListed = lastEnd >= 0 && LIST_JOIN.test(text.slice(lastEnd, m.at))
    const isPrWord = PR_WORD_BEFORE[m.forge].test(text.slice(0, m.at)) || isListed
    const isLinked = linked.has(`${m.forge}:${m.number}`)
    const isInRepo = isPrWord && repo !== null && repoForge === m.forge && !hasTwinIn(onForge(m.forge), m.number)
    const ref = !m.isBare
      ? m.ref
      : isLinked
        ? null
        : (tracked(m.number, m.forge) ?? (isInRepo && repo ? refOf(repo, m.number) : null))
    if (ref) named.push({ ref, isBare: m.isBare })
    if (ref || isLinked) lastEnd = m.end
  }

  return named
}

/**
 * The GitLab project a mention names: its path with the host of the session's repository or of a known merge request
 * in that project, or the path as written when it starts with a GitLab host in use, as in "gitlab.com/group/project".
 * A host in use is gitlab.com, or the host of the session's repository or of a known merge request.
 */
function gitlabProjectOf(path: string, known: string[], repo: string | null): string | null {
  const host = gitlabHostOf(path, known, repo)
  if (host) return `${host}/${path}`
  const [first = '', ...rest] = path.split('/')
  const isProjectPath = rest.length > 1
  const named = isProjectPath
    ? gitlabHostsIn(known, repo).find(h => glabHostname(h) === first.toLowerCase())
    : undefined

  return named ? `${named}/${rest.join('/')}` : null
}

function gitlabHostsIn(known: string[], repo: string | null): string[] {
  const repos = [...(repo ? [repo] : []), ...known.map(ref => splitRef(ref).repo)]
  const hosts = repos.filter(r => forgeOfRepo(r) === 'gitlab').map(r => r.split('/')[0]?.toLowerCase() ?? '')

  return ['gitlab.com', ...hosts]
}

/** The host of a GitLab project named by its path alone: the session's repository's, or a known merge request's. */
function gitlabHostOf(path: string, known: string[], repo: string | null): string | null {
  const isSame = (r: string) => forgeOfRepo(r) === 'gitlab' && gitlabParts(r).path.toLowerCase() === path.toLowerCase()
  const repos = [...(repo ? [repo] : []), ...known.map(ref => splitRef(ref).repo)]

  return repos.find(isSame)?.split('/')[0] ?? null
}

/**
 * The repository a name gives: "owner/name" on GitHub, or a GitLab project by its path. A path whose host is left out
 * takes the host of the session's repository or a known merge request of the same project, and a longer path with no
 * host is on gitlab.com. Null for a name that is no repository.
 */
export function repoOfName(name: string, known: string[], repo: string | null): string | null {
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(name)) return null
  const host = gitlabHostOf(name, known, repo)
  const parts = name.split('/')
  if (host) return `${host}/${name}`
  if (parts.length === 2) return name

  return parts[0]?.includes('.') ? name : `gitlab.com/${name}`
}

/** Whether two PRs of `known` share the number, so a bare mention of it names neither. */
function hasTwinIn(known: string[], n: string): boolean {
  return known.filter(ref => parseRef(ref).number === n).length > 1
}

/**
 * A ref's parts. `name` is the repository's last part, and `owner` all before it: a GitHub owner, or a GitLab
 * project's host and groups.
 */
export function parseRef(ref: string): { repo: string; owner: string; name: string; number: string; forge: Forge } {
  const { repo, number } = splitRef(ref)
  const parts = repo.split('/')

  return { repo, owner: parts.slice(0, -1).join('/'), name: parts.at(-1) ?? '', number, forge: forgeOfRef(ref) }
}
