import type { Help, Item } from '../../types'
import { clipboardStep } from './clipboard-steps'
import type { FileCopy } from './clipboard-steps'
import { baseName } from './open-targets'
import { linkCopy, pathCopy } from './other-machine'
import type { OtherMachine } from './other-machine'
import { messages } from './press-messages'
import { previewEffects } from './option-previews'
import { openPointEffects } from './point-opens'
import type { Effect } from '../view/press-reducer'
import { namedPrs, parseRef } from './pr-refs'
import { prName, prNumberText, prPageOf } from './forge'
import { shownPath } from './shown-paths'
import { isPromptCommand, linkName } from './step-forms'
import { clipLabel } from './text'

/**
 * A command can be any length, and its button copies or runs all of it, so a step with no name shows the command's start:
 * three lines of a button in a 300 px Codex tab.
 */
const COMMAND_LABEL_CHARS = 64

const commandLabel = (command: string) => clipLabel(command, COMMAND_LABEL_CHARS)

/** What a Copy step for a command shows, with the other computer it is for first, so a clipped label keeps it. */
function copiedCommandLabel(help: Extract<Help, { kind: 'terminal' }>): string {
  return help.computer === undefined
    ? (help.name ?? commandLabel(help.command))
    : commandLabel(`for ${help.computer}: ${help.name ?? help.command}`)
}

/** What one press of a step's button does: a step as it is saved, or the copy its command makes. */
type StepPart = Help | (FileCopy & { name: string })

function helpLabel(help: StepPart): string {
  return help.kind === 'open'
    ? `Open ${baseName(help.path)}`
    : help.kind === 'copy' || help.kind === 'copy-file'
      ? `Copy ${help.name ?? 'snippet'}`
      : help.kind === 'run'
        ? `Run ${help.name ?? commandLabel(help.command)}`
        : help.kind === 'terminal'
          ? `Copy ${copiedCommandLabel(help)}`
          : `Open ${help.name ?? linkName(help.url)}`
}

/**
 * A row's step: its button's label and what it does. `hostLabel` is set when a look on another computer draws the step
 * otherwise than the session's host does. A press names the step by the host's label, which the host checks.
 */
export type HelpStep = { label: string; step: StepPart[]; hostLabel?: string }

type TrackedPr = { ref: string; url: string | null }

/**
 * What a row's steps are named from: the PRs the session tracks, each with its address once a fetch read it, and the
 * session's repository and folder.
 */
export type SessionPrs = { tracked: TrackedPr[]; repo: string | null; folder: string | null }

export const NO_SESSION_PRS: SessionPrs = { tracked: [], repo: null, folder: null }

/**
 * A row's steps, each its own button, except that a snippet to copy and a file to open share one, as when a line goes
 * into the file. A command typed in the agent's prompt goes into no file.
 */
function steps(helps: StepPart[]): HelpStep[] {
  const copy = helps.find(h => h.kind === 'copy' && !isPromptCommand(h.text))
  const open = helps.find(h => h.kind === 'open')
  if (!copy || !open || copy.kind !== 'copy' || open.kind !== 'open')
    return helps.map(h => ({ label: helpLabel(h), step: [h] }))

  return helps
    .filter(h => h !== copy)
    .map(h =>
      h === open
        ? { label: `Copy ${copy.name ?? 'snippet'} and open ${baseName(open.path)}`, step: [copy, open] }
        : { label: helpLabel(h), step: [h] },
    )
}

/**
 * The name a PR link takes on its button. A PR the session tracks is "PR #12", or "merge request !12" on GitLab. One
 * it does not track may be an issue, since GitHub sends a pull link of an issue's number to the issue, so it is "#12",
 * or "repo#12" outside `repo`, and on GitLab "!12" or "project!12".
 */
function prLinkName(ref: string, isTracked: boolean, repo: string | null): string {
  const { repo: refRepo, name } = parseRef(ref)

  const isSessionRepo = refRepo.toLowerCase() === repo?.toLowerCase()

  return isTracked ? prName(ref) : isSessionRepo ? prNumberText(ref) : `${name}${prNumberText(ref)}`
}

const GITHUB_PR_OR_ISSUE_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/

const GITLAB_MR_URL = /^https?:\/\/([\w.-]+(?::\d+)?\/(?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)/

/**
 * "owner/repo#12" for a link to a GitHub PR or issue, or "host/group/project!12" for a link to a GitLab merge request,
 * or null. Issues and PRs share one set of numbers in a GitHub repository, and GitHub sends a pull or issue address of
 * either number to its page.
 */
function linkRef(url: string): string | null {
  const github = url.match(GITHUB_PR_OR_ISSUE_URL)
  const gitlab = github ? null : url.match(GITLAB_MR_URL)
  if (github) return `${github[1]}#${github[2]}`

  return gitlab ? `${gitlab[1]}!${gitlab[2]}` : null
}

/** A link to a GitHub PR's or issue's own page, or a GitLab merge request's, not to its diff, checks or one comment. */
const GITHUB_PR_OR_ISSUE_PAGE =
  /^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)|https?:\/\/[\w.-]+(?::\d+)?\/(?:[\w.-]+\/)+[\w.-]+\/-\/merge_requests)\/\d+\/?(?:\?[^#]*)?$/

const isSameRef = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** A word a link's name may start with that its button and its result already say, as in "Open token page". */
const LEADING_OPEN = /^open(?:\s+|$)/i

/**
 * A link named as its button names it. A link to a GitHub PR's or issue's own page takes the name its Open PR step would
 * have, whatever name it came with, since a name such as "PR" does not say which. A link to a page inside one takes it
 * only when it has no name. Any other name loses a leading "Open".
 */
function withLinkName(help: Help, { tracked, repo }: SessionPrs): Help {
  if (help.kind !== 'link') return help
  const ref = linkRef(help.url)
  if (ref && (GITHUB_PR_OR_ISSUE_PAGE.test(help.url) || !help.name)) {
    const isTracked = tracked.some(pr => isSameRef(pr.ref, ref))
    return { ...help, name: prLinkName(ref, isTracked, repo) }
  }
  const name = help.name?.replace(LEADING_OPEN, '') || null

  return name === help.name ? help : { ...help, name }
}

/**
 * One step that opens each PR the item's ask or context names, by `namedPrs`, that none of its steps links already.
 * The session's repository is for a PR named by its number alone.
 */
function prSteps(item: Item, { tracked, repo }: SessionPrs): HelpStep[] {
  const urls = new Map(tracked.map(pr => [pr.ref, pr.url]))
  const isLinked = (ref: string, url: string) =>
    item.helps.some(h => {
      const linked = h.kind === 'link' ? linkRef(h.url) : null
      return h.kind === 'link' && (h.url === url || (linked !== null && isSameRef(linked, ref)))
    })
  const named = namedPrs(
    [item.ask, item.context ?? '', item.instructions ?? ''].join('\n'),
    [...urls.keys()],
    repo,
  ).flatMap(ref => {
    const url = prPageOf(urls.get(ref), ref)
    return isLinked(ref, url) ? [] : [{ ref, url }]
  })
  const links = named.map(({ ref, url }) => ({
    kind: 'link' as const,
    url,
    name: prLinkName(ref, urls.has(ref), repo),
  }))
  const [only] = links
  if (!only) return []
  const isAllTracked = named.every(({ ref }) => urls.has(ref))
  const label =
    links.length === 1
      ? helpLabel(only)
      : isAllTracked
        ? `Open ${links.length} PRs`
        : clipLabel(`Open ${links.map(l => l.name).join(', ')}`, COMMAND_LABEL_CHARS)

  return [{ label, step: links }]
}

/**
 * A help that opens a path, a loopback link or an app link, which only the session's machine can open, as a copy of it.
 */
function helpThere(help: StepPart, there: OtherMachine): StepPart {
  const copy =
    help.kind === 'open'
      ? there.canOpenFiles
        ? null
        : pathCopy(help.path, baseName(help.path), there)
      : help.kind === 'link'
        ? linkCopy(help.url, help.name ?? linkName(help.url))
        : null

  return copy ? { kind: 'copy', ...copy } : help
}

/**
 * A step as a look on another computer draws it: one that opens a path, a loopback link or an app link copies it
 * instead. A step that copies a snippet and opens a file copies the snippet alone, since one press puts one thing on the
 * clipboard.
 */
function stepThere(s: HelpStep, there: OtherMachine): HelpStep {
  const step = s.step.map(h => helpThere(h, there))
  if (step.every((h, n) => h === s.step[n])) return s
  const [first, second] = s.step
  const kept = s.step.length === 2 && first?.kind === 'copy' && second?.kind === 'open' ? [first] : step
  const [only] = kept

  return { label: only && kept.length === 1 ? helpLabel(only) : s.label, step: kept, hostLabel: s.label }
}

/** A row's steps. `there` is the session's machine when the look runs on another computer, else null. */
export function stepsOf(item: Item, prs: SessionPrs, there: OtherMachine | null = null): HelpStep[] {
  const helps = item.helps.map(h => clipboardStep(h) ?? withLinkName(h, prs))
  const files = helps.flatMap(h => (h.kind === 'copy-file' || h.kind === 'open' ? [h.path] : []))
  const parts = helps.map(h =>
    h.kind === 'copy-file' ? { ...h, name: `the text in ${shownPath(h.path, files, prs.folder)}` } : h,
  )
  const all = [...steps(parts), ...prSteps(item, prs)]

  return there === null ? all : all.map(s => stepThere(s, there))
}

export function stepIconKind(step: HelpStep | undefined): 'run' | 'copy' | 'open' | undefined {
  if (!step) return undefined
  if (step.step.some(h => h.kind === 'run')) return 'run'
  const first = step.step[0]?.kind
  if (first === undefined) return undefined

  return first === 'open' || first === 'link' ? 'open' : 'copy'
}

function helpEffect(item: Item, help: StepPart): Effect {
  switch (help.kind) {
    case 'run':
      return { kind: 'send', text: messages.run(item, help.command), by: { id: item.id, action: 'run' } }
    case 'open':
      return { kind: 'open', target: help.path, name: baseName(help.path) }
    case 'link':
      return { kind: 'open', target: help.url, name: help.name ?? linkName(help.url) }
    case 'copy':
      return { kind: 'copy', text: help.text, name: help.name ?? 'snippet', isCommand: false }
    case 'copy-file':
      return help
    case 'terminal': {
      const name = help.name ?? clipLabel(help.command, 32)
      return help.computer === undefined
        ? { kind: 'copy', text: help.command, name, isCommand: true }
        : { kind: 'copy', text: help.command, name: `${name} for ${help.computer}`, isCommand: false }
    }
  }
}

export function stepEffects(item: Item, step: HelpStep): Effect[] {
  return step.step.map(h => helpEffect(item, h))
}

/** The opens and copies a Local press on a row runs, which a look shows as pending as soon as it is pressed. */
export function localEffects(
  row: { item: Item | null; steps: readonly HelpStep[]; otherMachine: OtherMachine | null },
  press: { action: string; step?: number; name?: string },
): Effect[] {
  if (!row.item) return []
  if (press.action === 'previews') return previewEffects(row.item, row.otherMachine)
  if (press.action === 'open-point') return openPointEffects(row.item, press.name ?? '', row.otherMachine)
  const step = press.action === 'step' && press.step !== undefined ? row.steps[press.step] : undefined

  return step ? stepEffects(row.item, step) : []
}
