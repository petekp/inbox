import type { SessionStatus, Subject, SubjectStatus } from '../../types'

/** The most words the call may write in a subject's name and where it stands, and in the head's description. The head's title is a name. */
export const NAME_WORDS = 3
export const TEXT_WORDS = 4
export const DESCRIPTION_WORDS = 8
/**
 * The most open subjects the call keeps. The Status page folds the open subjects past it into "N more", except held
 * ones, ones changed since the last look and ones with a child row under them.
 */
export const OPEN_SUBJECTS = 6
/** Limits code holds an answer to when the call writes past the words it was asked for. */
export const NAME_KEPT = 20
export const TEXT_KEPT = 12
export const DESCRIPTION_KEPT = 14
/** The most words the call may write on what happens next in a step, and on a choice the agent made alone. */
export const STEP_NEXT_WORDS = 12
export const DECIDED_WORDS = 10
/** Limits code holds those to, and the name of someone outside the session who has a step. */
export const STEP_NEXT_KEPT = 20
export const WHO_KEPT = 5
/** The most names a step's owner line lists. */
export const WHO_MAX = 3
/** The most choices the agent made alone that stand at once, and the newest that a session saves, standing or not. */
export const DECIDED_KEPT = 10
export const DECIDED_SAVED = 2 * DECIDED_KEPT
/** The words of each ask the call reads. */
export const ASK_READ_WORDS = 30
/** Finished subjects the call reads, so it does not add one again. */
export const FINISHED_READ = 10
/** The most milestones a goal keeps, and the fewest a GOAL line needs. */
export const MILESTONES_MAX = 5
export const MILESTONES_MIN = 2
/** The most milestones the agent may set with `set_milestones`: an approved plan often has more phases than the Status call may name. */
export const AGENT_MILESTONES_MAX = 12
/** How many finished milestones of earlier goals a Status keeps. */
export const PAST_STEPS_KEPT = 20
/**
 * The most subjects, open or done, one open milestone should serve, as many as the open subjects the page keeps. Past it
 * the milestone collects whatever work comes along instead of naming one outcome, and the Status call is asked to split
 * it by theme.
 */
export const MILESTONE_SUBJECTS = 6
/** How long an inferred goal with no open linked work goes without moving forward before the work counts as having left it. */
export const GOAL_LEFT_MS = 30 * 60_000
/** How long a queued or waiting subject holds an inferred goal without a change, and how many later subjects outside the goal it then takes to let the goal go. */
export const GOAL_HELD_MS = 4 * 60 * 60_000
export const GOAL_LEFT_SUBJECTS = 3
/**
 * What the Status call is told to write as where a subject ended, when the person files its work for later. Work
 * closed this way is not delivered, so it does not finish a milestone.
 */
export const FILED_FOR_LATER = 'filed for later'
/** Whether `s` closed done as work the person filed for later, as its text says. */
export const isFiledForLater = (s: Pick<Subject, 'status' | 'text'>): boolean =>
  s.status === 'done' && s.text.toLowerCase().includes(FILED_FOR_LATER)
/** How many removed goals the call is told not to set again. */
export const REMOVED_KEPT = 10
/** How long an open subject goes without a change before its row says how long it has been idle, as "idle 2d". */
export const IDLE_AFTER_MS = 24 * 60 * 60_000
/** How long an ended child stays saved, so a delegate prompted again keeps its id and name. */
export const CHILD_KEPT_MS = 24 * 60 * 60_000
export const CHILDREN_KEPT = 50
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'for',
  'to',
  'in',
  'on',
  'and',
  'or',
  'is',
  'it',
  'its',
  'now',
  'be',
  'by',
  'at',
  'with',
])

export const NL = '\n'

export const EMPTY_SESSION_STATUS: SessionStatus = {
  head: null,
  subjects: [],
  children: [],
  askSubjects: {},
  prSubjects: {},
  nextId: 1,
  nextChildId: 1,
  lastLookAt: null,
  missedInLastLook: {},
  look: null,
  lastCallReadAt: null,
  goal: null,
  removedGoals: [],
  goalRemoved: null,
  milestones: [],
  nextMilestoneId: 1,
  serves: {},
  goalRefused: null,
  changedAt: null,
  quietCalls: 0,
}

export type OpenStatus = Exclude<SubjectStatus, 'done' | 'dropped'>

export const OPEN_STATUSES: readonly OpenStatus[] = ['working', 'queued', 'waits-on-other']

export const STATUSES: readonly SubjectStatus[] = [...OPEN_STATUSES, 'done', 'dropped']

/** Unit symbols a number may carry, in lower case, as in "100 ms", "2 GB" or "120 Hz". */
const UNIT_SYMBOLS = new Set([
  ...['ns', 'us', 'µs', 'μs', 'ms', 's', 'sec', 'secs', 'min', 'mins', 'h', 'hr', 'hrs'],
  ...['', 'k', 'm', 'g', 't'].flatMap(prefix => [`${prefix}b`, `${prefix}b/s`, `${prefix}bps`, `${prefix}hz`]),
  ...['kib', 'mib', 'gib', 'tib', 'px', 'pt', 'em', 'rem', 'dp', 'dpi', 'fps', 'rpm', '%', 'percent'],
])

const UNIT_WORDS = ['nanosecond', 'microsecond', 'millisecond', 'second', 'minute', 'hour', 'day', 'week', 'month']
const PLURAL_UNIT_WORDS = new Set(
  [...UNIT_WORDS, 'byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'pixel'].map(unit => `${unit}s`),
)

/**
 * Whether `word` is the unit of `before`, as "ms" in "100 ms". A singular unit word counts only after 1: after another
 * number it names a thing, as "second" in "Phase 2 second pass".
 */
function isUnitOf(word: string, before: string): boolean {
  const number = /^[<>~≤≥]?(\d[\d.,]*)$/.exec(before)?.[1]
  const unit = word.toLowerCase().replace(/[.,;:!?)]+$/, '')
  if (number === undefined) return false

  return UNIT_SYMBOLS.has(unit) || PLURAL_UNIT_WORDS.has(unit) || (number === '1' && UNIT_WORDS.includes(unit))
}

/** The words of `text` as the Status call is asked to count them in a name: a number and its unit, as "100 ms", are one. */
export function nameWords(text: string): string[] {
  const words: string[] = []
  let before = ''
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const last = words.length - 1
    const isUnit = last >= 0 && isUnitOf(word, before)
    if (isUnit) words[last] = `${words[last]} ${word}`
    else words.push(word)
    before = word
  }

  return words
}

/** How many words `text` has as the Status call is asked to count them in a name. */
export function wordCount(text: string): number {
  return nameWords(text).length
}

/** The first `limit` words of `text`, with an ellipsis when words were cut. */
export function clipWords(text: string, limit: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean)

  return words.length <= limit ? words.join(' ') : `${words.slice(0, limit).join(' ')}…`
}

/** The content words of `text`, lower case. A dot inside a word stays, as in "1.4.2" or "file.ts", and one at either end goes. */
export function words(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}#.]+/gu) ?? []

  return new Set(matches.map(w => w.replace(/^\.+|\.+$/g, '')).filter(w => w !== '' && !STOP_WORDS.has(w)))
}

/** The content words of `text` as one key, equal for two texts with the same words in any order. */
export const sameWordsKey = (text: string): string => [...words(text)].sort().join(' ')

/** Whether two texts have the same content words, in any order. */
export const hasSameWords = (a: string, b: string): boolean => sameWordsKey(a) === sameWordsKey(b)

/** The words that only say what kind of number follows, as in "PR 3655" or "issue #12". */
const NUMBER_KINDS = new Set(['pr', 'prs', 'pull', 'request', 'issue', 'issues', 'ticket', 'gh'])

/**
 * Whether `name` is only a PR or issue number, as "#3655", "PR 3655", "PR3655" or "issue 12": it names no work. A
 * bare number, as "502", may name work, so it needs a # or a kind word.
 */
export function isNumberOnly(name: string): boolean {
  const all = [...words(name)]
  const isTagged = (w: string) => /^(#|pr|gh-?)\d+$/.test(w)
  const isBare = (w: string) => /^\d+$/.test(w)
  const hasKind = all.some(w => NUMBER_KINDS.has(w))
  const isNumber = (w: string) => isTagged(w) || (hasKind && isBare(w))

  return all.some(isNumber) && all.every(w => isNumber(w) || NUMBER_KINDS.has(w))
}

/** A word that names a version, as "2.5", "0.3.0" or "v1.2". */
export const VERSION = /^v?\d+(\.\d+)+$/

/** Whether `name` and `other` each name a version and share none, as "2.6 beta" and "2.5 published" do. "2.5" and "2.5.0" are one version. */
export function namesOtherVersion(name: string, other: string): boolean {
  const versions = (text: string) =>
    [...words(text)].filter(w => VERSION.test(w)).map(w => w.replace(/^v/, '').replace(/(\.0)+$/, ''))
  const mine = versions(name)
  const theirs = new Set(versions(other))

  return mine.length > 0 && theirs.size > 0 && !mine.some(v => theirs.has(v))
}

export function nameKey(name: string): string {
  return [...words(name)].sort().join(' ')
}

const SUFFIXES = ['ing', 'ed', 'es', 's']

/** A word cut to a rough stem, so "ship", "ships", "shipped" and "shipping" match. A word with a digit stays whole. */
export function stem(word: string): string {
  if (/\d/.test(word)) return word
  const suffix = SUFFIXES.find(s => word.endsWith(s) && word.length - s.length >= 3) ?? ''
  const cut = word.slice(0, word.length - suffix.length)
  const base = cut.length > 3 && cut.endsWith('e') ? cut.slice(0, -1) : cut

  return base.replace(/([b-df-hj-np-tv-z])\1$/, '$1')
}

export function stems(text: string): Set<string> {
  return new Set([...words(text)].map(stem))
}

/** Whether two names are named alike: every key word of the one with fewer key words is in the other. */
export function isNamedAlike(a: string, b: string): boolean {
  const [x, y] = [stems(a), stems(b)]
  const [short, long] = x.size <= y.size ? [x, y] : [y, x]

  return short.size > 0 && [...short].every(w => long.has(w))
}

export function isOpen(s: Pick<Subject, 'status'>): boolean {
  return s.status !== 'done' && s.status !== 'dropped'
}

/** The subject a Status line's ref names: the one with that id, else the first open subject with that name. */
export function findSubject(subjects: readonly Subject[], ref: string): Subject | null {
  const key = nameKey(clipWords(ref, NAME_KEPT))

  return subjects.find(s => s.id === ref) ?? subjects.find(s => isOpen(s) && nameKey(s.name) === key) ?? null
}

/** Whether a subject is under way: working, or waiting on something outside the session. */
export function isUnderWay(s: Pick<Subject, 'status'>): boolean {
  return s.status === 'working' || s.status === 'waits-on-other'
}
