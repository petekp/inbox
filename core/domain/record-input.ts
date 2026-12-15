// A `record` call's input read into the shapes the inbox keeps, with every problem that keeps it from being recorded.

import type { Help, Item } from '../../types'
import { descriptionsFor } from './dialogs'
import { MAX_OPTIONS, PREVIEW_MAX_CHARS, RECORD_LIMITS, recordFields, tooLongTexts } from './field-limits'
import { stepHelp } from './reply-parse'
import { isLoopbackLink } from './other-machine'
import { fileLinkPath, isAppLink, onComputer } from './step-forms'
import { TOOL_FIELDS } from './tool-schemas'

const MAX_STEPS = 3
/** The most steps a record reads, so a record with a few that are left out still keeps 3 of each kind. */
const READ_STEPS = MAX_STEPS + 3
/** Other names agents give `rec`. */
const REC_NAMES = ['recommended', 'recommendation']
/** The fields an option given as an object names its label by, and its note by. */
const LABEL_FIELDS = ['label', 'text', 'value', 'option', 'name']
const NOTE_FIELDS = ['description', 'note', 'option_note']

/** The open question, task or finding a record names by its id, or null for a new one. */
type RecordTarget = {
  id: string
  kind: Item['kind'] | 'finding'
  options: readonly string[]
  rec: string | null
} | null

/**
 * A record's steps. `helps` are its commands, files and links. `plain` are a task's steps written as plain
 * instructions, such as "Wake the test phone", which the row shows under the task's ask.
 */
export type Steps = { helps: Help[]; plain: string[]; isAnyLeftOut: boolean }

type RecordInput = {
  /** The input with `options` as labels, `option_notes` in their order, and `rec` as the option it names. */
  input: Record<string, unknown>
  /** Each reason the record is refused, as a sentence. */
  problems: string[]
  /** The fields the call gave that `record` does not have. */
  ignored: string[]
  /** The option `rec` named when `rec` was not that option's text, such as an index. */
  readRec: string | null
  steps: Steps
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** `text` with each Unicode escape an agent wrote out as plain characters, such as \u21a9 for "↩", decoded. */
function unescaped(text: string): string {
  return text.replace(/\\u\{([\da-f]{1,6})\}|\\u([\da-f]{4})/gi, (escape, point?: string, unit?: string) => {
    const code = parseInt(point ?? unit ?? '', 16)
    if (point === undefined) return String.fromCharCode(code)

    return code <= 0x10ffff ? String.fromCodePoint(code) : escape
  })
}

function sameText(a: string, b: string): boolean {
  return a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()
}

function firstText(fields: Record<string, unknown>, names: readonly string[], read = text): string {
  return names.map(name => read(fields[name])).find(Boolean) ?? ''
}

/** An option's label or note: its escapes decoded, then trimmed, so one written as an escaped space is blank. */
function decodedText(value: unknown): string {
  return typeof value === 'string' ? unescaped(value).trim() : ''
}

/** Options given as text, or as objects with a label and a description, which becomes the option's note. */
function readOptions(given: readonly unknown[]): { labels: string[]; notes: string[]; problems: string[] } {
  const read = given.map((option, i) => {
    const fields = option !== null && typeof option === 'object' ? (option as Record<string, unknown>) : {}
    const label = typeof option === 'string' ? decodedText(option) : firstText(fields, LABEL_FIELDS, decodedText)
    return {
      label,
      note: typeof option === 'string' ? '' : firstText(fields, NOTE_FIELDS, decodedText),
      problem: label ? '' : `item ${i + 1} of options has no label.`,
    }
  })
  const kept = read.filter(r => r.label !== '')
  const repeats = kept.flatMap((r, i) => {
    const first = kept.findIndex(k => sameText(k.label, r.label))
    return first < i ? [`options ${first + 1} and ${i + 1} are both "${r.label}": give each option once.`] : []
  })

  return {
    labels: kept.map(r => r.label),
    notes: kept.map(r => r.note),
    problems: [...read.flatMap(r => (r.problem ? [r.problem] : [])), ...repeats],
  }
}

/** `option_notes` given as an object keyed by option text, in the order of `options`. */
function notesByOption(
  given: Record<string, unknown>,
  options: readonly string[],
): { notes: string[]; problems: string[] } {
  const notes = options.map(() => '')
  const problems = Object.entries(given).flatMap(([key, value]) => {
    const exact = options.findIndex(o => sameText(o, unescaped(key)))
    const at = exact >= 0 ? exact : options.findIndex(o => descriptionsFor([o], { [key]: '' }) !== null)
    if (at < 0) return [`option_notes has a note for "${key}", which is none of the options.`]
    notes[at] = decodedText(value)
    return []
  })

  return { notes, problems }
}

/** The option `rec` names: its text, as `sameText` compares it once escapes are decoded, or its index from 0. */
function readRec(
  rec: unknown,
  options: readonly string[],
): { rec: string | null; readRec: string | null; problem: string } {
  const none = { rec: null, readRec: null, problem: '' }
  if (rec === undefined || rec === null || (typeof rec === 'string' && rec.trim() === '')) return none
  if (typeof rec === 'number') {
    const option = Number.isInteger(rec) ? options[rec] : undefined
    return option === undefined
      ? { ...none, problem: `rec ${rec} is no option's index. Give the option's text, copied from options.` }
      : { rec: option, readRec: option, problem: '' }
  }
  if (typeof rec !== 'string') return { ...none, problem: "rec must be an option's text, copied from options." }
  const given = decodedText(rec)
  const exact = options.find(o => sameText(o, given))
  const compared = options.map(o => `"${o}"`).join(', ')

  return exact
    ? { rec: exact, readRec: null, problem: '' }
    : {
        ...none,
        problem: `rec "${given}" is none of the options, which are ${compared}. Copy one exactly, or give its index from 0.`,
      }
}

/** The four numbers of an IPv4 address as the URL parser writes it, or null when `host` is not one. */
function ipv4Of(host: string): number[] | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)

  return parts ? parts.slice(1).map(Number) : null
}

/** Whether an IPv4 address is loopback, link-local, private (RFC 1918) or in 100.64.0.0/10, where Tailscale puts its machines. */
function isPrivateIpv4([a = 0, b = 0]: readonly number[]): boolean {
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/**
 * Whether an IPv6 address, as the URL parser writes it, is loopback, unique local (fc00::/7, where Tailscale puts its
 * machines) or link-local (fe80::/10).
 */
function isPrivateIpv6(address: string): boolean {
  return address === '::1' || /^f[cd][\da-f]{2}:/.test(address) || /^fe[89ab][\da-f]:/.test(address)
}

/**
 * Whether `host`, a URL's hostname, is this computer or a private network's, such as a Tailscale machine, where http is
 * expected. An address counts by its whole value, and a name by having one label or a private suffix.
 */
function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase()
  if (name.startsWith('[')) return isPrivateIpv6(name.slice(1, -1))
  const ipv4 = ipv4Of(name)
  if (ipv4) return isPrivateIpv4(ipv4)

  return !name.includes('.') || /\.(?:localhost|local|internal|lan|home\.arpa|ts\.net)$/.test(name)
}

/**
 * The link a step gives, alone or as "Open <link>": an https link, an http link to a private host, a link that opens an
 * app, or a file:// link, which opens its path.
 */
function linkStep(step: string): Help | null | 'refused' {
  const link = /^(?:open|visit|go to|see)\s+([a-z][a-z0-9+.-]*:\S+?)\.?$/i.exec(step)?.[1] ?? step
  const path = fileLinkPath(link)
  if (path !== null) return { kind: 'open', path }
  const isAppStep = isAppLink(link)
  if (!isAppStep && !/^https?:\/\//i.test(link)) return null
  try {
    const url = new URL(link)
    const isUsable = isAppStep || url.protocol === 'https:' || isPrivateHost(url.hostname) || isLoopbackLink(url.href)
    return isUsable ? { kind: 'link', url: url.href, name: null } : 'refused'
  } catch {
    return 'refused'
  }
}

/** Every step a record call gives, so a count of them includes the ones past `READ_STEPS`. */
function givenSteps(given: unknown): string[] {
  return Array.isArray(given) ? given.map(text).filter(Boolean) : []
}

export const NO_FOUND_PATHS: ReadonlySet<string> = new Set()

/** A path from the root or the home folder with whitespace in it, such as "/Users/me/My Project/notes.md". */
const SPACED_PATH = /^(?:\/|~\/)\S*\s/

/** A path with one name from the root, such as "/tmp", which looks like a command typed in the agent's prompt. */
const ROOT_NAME = /^\/[^/\s]+$/

/** A step written as "Open <path>", with a path from the root or the home folder, as "Open <link>" names a link. */
const OPEN_PATH = /^(?:open|see)\s+((?:\/|~\/)\S.*?)\.?$/i
const OPEN_WORD = /^(?:open|see)\s+/i

/**
 * The path a step names that only a check that it exists can tell from a command or a sentence: a path with whitespace
 * in it, which could be a program's path and its arguments, as in "/usr/local/bin/tool --help", a path with one name
 * from the root, which could be a command typed in the agent's prompt, or the path in "Open <path>", which could be a
 * plain instruction. Null for any other step.
 */
function pathToFind(step: string): string | null {
  const path = OPEN_PATH.exec(step)?.[1] ?? (SPACED_PATH.test(step) || ROOT_NAME.test(step) ? step : null)

  return path !== null && path.length <= 300 ? path : null
}

/** A host's calls that find a file or folder: whether a path exists, and the home folder a leading "~/" stands for. */
type PathCalls = { exists: (path: string) => Promise<boolean>; home: () => Promise<string | null | undefined> }

/** The paths `pathToFind` reads from a record call's steps that exist on this computer as a file or folder. */
export async function foundPathSteps(raw: Record<string, unknown>, calls: PathCalls): Promise<ReadonlySet<string>> {
  const paths = givenSteps(raw.steps)
    .slice(0, READ_STEPS)
    .flatMap(step => pathToFind(step) ?? [])
  if (paths.length === 0) return NO_FOUND_PATHS
  const home = paths.some(path => path.startsWith('~/')) ? await calls.home().catch(() => null) : null
  const found = await Promise.all(
    paths.map(path => {
      const full = path.startsWith('~/') ? (home ? `${home}${path.slice(1)}` : null) : path
      return full === null ? false : calls.exists(full).catch(() => false)
    }),
  )

  return new Set(paths.filter((_, n) => found[n]))
}

/** A step's file, link or command, null for a plain instruction, or 'refused' for a link the inbox does not keep. */
function readStep(step: string, foundPaths: ReadonlySet<string>): Help | null | 'refused' {
  const elsewhere = onComputer(step)
  if (elsewhere !== null) return stepOn(elsewhere.computer, elsewhere.step, foundPaths)
  const path = pathToFind(step)
  if (path !== null && foundPaths.has(path)) return { kind: 'open', path }

  return linkStep(step) ?? stepHelp(step)
}

/**
 * A step written for another computer. A web link opens the same page anywhere, except a loopback link, which opens on
 * the computer that opens it. Anything else the step names is that computer's, so its button copies it and names the
 * computer, and no press runs or opens it here.
 */
function stepOn(computer: string, step: string, foundPaths: ReadonlySet<string>): Help | null | 'refused' {
  const help = readStep(step, foundPaths)
  if (help === null || help === 'refused') return help
  if (help.kind === 'open') return { kind: 'terminal', command: step.replace(OPEN_WORD, ''), name: null, computer }
  if (help.kind !== 'link') return { kind: 'terminal', command: step, name: null, computer }
  const isLinkAnywhere = /^https?:/i.test(help.url) && !isLoopbackLink(help.url)

  return isLinkAnywhere ? help : { kind: 'terminal', command: help.url, name: null, computer }
}

/**
 * Whether a help is a file or link for another computer, which its button copies: its text reads as a file or link
 * would here, without a check that a path exists, which only that computer could make.
 */
function isFileOrLinkThere(help: Help): boolean {
  if (help.kind !== 'terminal' || help.computer === undefined) return false
  const here = readStep(help.command, NO_FOUND_PATHS)

  return here !== null && here !== 'refused' && (here.kind === 'open' || here.kind === 'link')
}

/**
 * A record's `steps`. A question keeps only files and links, with a file or link for another computer as a Copy step.
 * A task keeps commands too, and plain instructions.
 * `foundPaths` are the paths `foundPathSteps` found, which are files or folders.
 */
function readSteps(kind: Item['kind'], given: unknown, foundPaths: ReadonlySet<string>): Steps {
  const steps = givenSteps(given)
  const helps: Help[] = []
  const plain: string[] = []
  for (const step of steps.slice(0, READ_STEPS)) {
    const help = readStep(step, foundPaths)
    const isUsable =
      help !== null &&
      help !== 'refused' &&
      (kind === 'task' || help.kind === 'open' || help.kind === 'link' || isFileOrLinkThere(help))
    if (isUsable) helps.push(help)
    else if (kind === 'task' && help === null) plain.push(step)
  }
  const kept = { helps: helps.slice(0, MAX_STEPS), plain: plain.slice(0, MAX_STEPS) }

  return { ...kept, isAnyLeftOut: kept.helps.length + kept.plain.length < steps.length }
}

/** A task's plain steps as the text the row shows under its ask. */
export function instructionsText(steps: Steps): string {
  return steps.plain.map(s => (/[.!?…:]$/.test(s) ? s : `${s}.`)).join(' ')
}

/** What a record's answer says when some of its steps were left out. */
export function stepsLeftOutText(kind: Item['kind'], steps: Steps): string {
  if (!steps.isAnyLeftOut) return ''

  return kind === 'task'
    ? ' Some steps were left out: a task keeps 3 commands, files or links and 3 plain steps, and an http link must go to this computer or a private network.'
    : ' Some steps were not an absolute file path or a link, so they are left out.'
}

/**
 * Reads a `record` call. Options may come as objects with a label and a description, `option_notes` as an object keyed
 * by option text, and `rec` as an option's index from 0. A record of `target` may leave out any field, and gives
 * options only to replace the target's. `foundPaths` are its steps that `foundPathSteps` found.
 */
export function readRecordInput(
  raw: Record<string, unknown>,
  target: RecordTarget = null,
  foundPaths: ReadonlySet<string> = NO_FOUND_PATHS,
): RecordInput {
  const input: Record<string, unknown> = { ...raw }
  const recName = REC_NAMES.find(name => raw[name] !== undefined)
  if (input.rec === undefined && recName) input.rec = raw[recName]
  const ignored = Object.keys(raw).filter(k => !TOOL_FIELDS.record.includes(k) && !REC_NAMES.includes(k))
  if (input.kind === undefined && target) input.kind = target.kind
  const kind = input.kind
  const result = { input, ignored, readRec: null, steps: { helps: [], plain: [], isAnyLeftOut: false } }
  if (kind !== 'question' && kind !== 'task' && kind !== 'finding')
    return { ...result, problems: ['kind must be question, task or finding.'] }
  if (target && kind !== target.kind)
    return { ...result, problems: [`${target.id} is a ${target.kind}, so kind must be ${target.kind}.`] }
  if (kind === 'finding') return { ...result, problems: findingProblems(input, target) }

  return readAsk(raw, input, kind, target, ignored, foundPaths)
}

function findingProblems(input: Record<string, unknown>, target: RecordTarget): string[] {
  const isTitleOrDetailMissing = text(input.title) === '' || text(input.detail) === ''
  const isKindKnown = ['issue', 'opportunity', '', undefined].includes(input.finding_kind as string | undefined)

  return [
    ...(target === null && isTitleOrDetailMissing ? ['a finding needs a title and a detail.'] : []),
    ...(isKindKnown ? [] : ['finding_kind must be issue or opportunity.']),
    ...tooLongTexts(input, RECORD_LIMITS, recordFields(input)),
  ]
}

function readAsk(
  raw: Record<string, unknown>,
  input: Record<string, unknown>,
  kind: 'question' | 'task',
  target: RecordTarget,
  ignored: string[],
  foundPaths: ReadonlySet<string>,
): RecordInput {
  const problems: string[] = []
  if (target === null && text(input.ask) === '') problems.push(`a ${kind} needs an ask.`)
  const isOptionsGiven = Array.isArray(raw.options)
  const read = readOptions(isOptionsGiven ? (raw.options as unknown[]) : [])
  const options = isOptionsGiven ? read.labels : [...(target?.options ?? [])]
  problems.push(...read.problems)
  if (isOptionsGiven) input.options = read.labels
  if (read.labels.length > MAX_OPTIONS)
    problems.push(`options has ${read.labels.length} options, more than the ${MAX_OPTIONS} a row shows.`)
  if (kind === 'question' && (target === null || isOptionsGiven) && options.length === 0)
    problems.push('a question needs at least one option.')
  const notes = raw.option_notes
  if (notes !== null && typeof notes === 'object' && !Array.isArray(notes)) {
    const keyed = notesByOption(notes as Record<string, unknown>, options)
    input.option_notes = keyed.notes
    problems.push(...keyed.problems)
  } else if (Array.isArray(notes)) input.option_notes = notes.map(n => (typeof n === 'string' ? decodedText(n) : n))
  else if (notes === undefined && read.notes.some(Boolean)) input.option_notes = read.notes
  const rec = kind === 'question' ? readRec(input.rec, options) : { rec: null, readRec: null, problem: '' }
  input.rec = rec.rec ?? undefined
  if (rec.problem) problems.push(rec.problem)
  const steps = readSteps(kind, raw.steps, foundPaths)
  const instructions = instructionsText(steps)
  if (instructions.length > RECORD_LIMITS.context)
    problems.push(
      `the plain steps have ${instructions.length} characters together, more than the ${RECORD_LIMITS.context} the user's row shows.`,
    )
  const keptRec = target?.rec != null && options.includes(target.rec) ? target.rec : null
  const limits = { ...RECORD_LIMITS, previews: PREVIEW_MAX_CHARS }
  const fields = [
    ...recordFields({ ...input, rec: input.rec ?? keptRec ?? undefined }),
    ...(kind === 'question' ? (['previews'] as const) : []),
  ]
  problems.push(...tooLongTexts(input, limits, fields))

  return { input, problems, ignored, readRec: rec.readRec, steps }
}

/** The answer to a record refused for `problems`: each one, so the agent can fix them all in one call. */
export function refusalText(problems: readonly string[]): string {
  if (problems.length === 1) return `Not recorded: ${problems[0]}`

  return `Not recorded. Fix each of these and record it again: ${problems.map((p, i) => `(${i + 1}) ${p}`).join(' ')}`
}

/** What a record's answer says about fields `record` does not have. */
export function ignoredText(ignored: readonly string[]): string {
  if (ignored.length === 0) return ''
  const names = ignored.map(name => `"${name}"`).join(', ')

  return ` It ignored ${names}: record has no field by ${ignored.length === 1 ? 'that name' : 'those names'}.`
}

/** The fields `changed` names, as an answer lists them. */
export function fieldList(changed: readonly string[]): string {
  return changed.length < 2 ? changed.join('') : `${changed.slice(0, -1).join(', ')} and ${changed.at(-1)}`
}
