import type { SubjectStatus } from '../../types'
import { afterCorrections, standingRef } from './status-corrections'
import type { Line } from './status-corrections'
import { clipWords, NAME_KEPT, nameKey, NL, OPEN_STATUSES, STATUSES } from './status-limits'
import type { OpenStatus } from './status-limits'
import type { FinishedFor } from './status-retry-finished'

/** One line of the Status call's answer. */
export type Op =
  | { kind: 'none' }
  | { kind: 'new'; status: OpenStatus; name: string; text: string }
  | { kind: 'set'; ref: string; status: OpenStatus; text: string }
  /** `stillNeeds` is what must still happen before the person has the work, absent when nothing does. */
  | { kind: 'done'; ref: string; text: string; stillNeeds?: string }
  | { kind: 'drop'; ref: string; why: string; into: string | null }
  | { kind: 'was'; ref: string; text: string }
  | { kind: 'head'; title: string; description: string }
  /** `ref` is a running child's id, an open ask's id or an open PR's ref. `subject` may name a milestone. */
  | { kind: 'link'; ref: string; subject: string }
  /** A goal the call sets from the session's work, with the milestones it needs. Code applies it only when it may. */
  | { kind: 'goal'; text: string; milestones: GoalMilestone[] }
  /** Clears an inferred goal the session's work has left, when no next goal is clear. */
  | { kind: 'retire'; why: string }
  | { kind: 'milestone'; status: SubjectStatus; name: string; text: string }
  /** `milestone` is null for work the goal does not need. */
  | { kind: 'serves'; subject: string; milestone: string | null }
  /** Names the queued milestone the work takes up after the one under way. */
  | { kind: 'next'; ref: string }
  /** What is left of an open milestone and who has it. */
  | { kind: 'step'; ref: string; who: string; work: string; next: string }
  /** A choice the agent made alone, with its reason, which is empty when the agent gave none. */
  | { kind: 'decided'; what: string; why: string }
  /** `GOAL: -`: no goal fits the work yet, the answer to the next-goal ask when the session has no open work. */
  | { kind: 'no-goal' }
  /** A goal the person could start next, with its evidence and the names of its steps. */
  | { kind: 'suggest'; text: string; evidence: string; steps: string[] }
  /** `SUGGEST: -`: nothing in the session is worth suggesting. */
  | { kind: 'no-suggest' }

/** A milestone as a GOAL line writes it: its status, its name, and where it stands, which is empty when the line gives none. */
type GoalMilestone = { status: SubjectStatus; name: string; text: string }

/** What the Status call answered: nothing to change, or the changes to make. */
export type StatusAnswer = { kind: 'unchanged' } | { kind: 'ops'; ops: Op[] }

const LINE =
  /^\s*[-*]?\s*(NO CHANGE|NOCHANGE|UNCHANGED|NEW|SET|DONE|DROP|WAS|HEAD|LINK|GOAL|RETIRE|MILESTONE|SERVES|NEXT|STEP|DECIDED|SUGGEST)\s*(?::\s*(.*))?$/i

/** Keywords that also start a line of prose, as in "Step: run the tests", so they count only in capitals. */
const CAPITALS_ONLY: ReadonlySet<string> = new Set(['STEP', 'DECIDED', 'SUGGEST'])

const CORRECTION = /^\W*corrections?\b/i
function fields(value: string): string[] {
  return value.split('|').map(f => f.trim())
}

/** Whether a field holds only the word "placeholder", which the model writes in a draft line it means to discard. */
function isPlaceholder(field: string): boolean {
  return /^placeholder$/i.test(field)
}

/** A status word as the model writes it, with spaces and underscores read as hyphens and the close forms of waits-on-other read as it. */
function statusWord(s: string | undefined): string | undefined {
  const word = s?.toLowerCase().replace(/[\s_]+/g, '-')

  return word !== undefined && /^(waits?|waiting)-on-others?$/.test(word) ? 'waits-on-other' : word
}

function openStatus(s: string | undefined): OpenStatus | null {
  return OPEN_STATUSES.find(o => o === statusWord(s)) ?? null
}

function anyStatus(s: string | undefined): SubjectStatus | null {
  return STATUSES.find(o => o === statusWord(s)) ?? null
}

/**
 * A GOAL line's milestones, as `status name: where it stands; status name`, where it stands being optional. A milestone
 * with no known status is left out.
 */
function goalMilestones(value: string | undefined): GoalMilestone[] {
  return (value ?? '').split(';').flatMap(part => {
    const m = /^\s*(\S+)\s+(.+?)(?::\s*(.*?))?\s*$/.exec(part)
    const status = anyStatus(m?.[1])
    return status && m?.[2] ? [{ status, name: m[2], text: m[3] ?? '' }] : []
  })
}

/**
 * A GOAL line's text and the field that holds its milestones. The model sometimes writes `;` in place of the `|` after
 * the goal's text, as `GOAL: outcome; working name: where it stands; queued name`. A line with no `|` then ends its
 * text at the first `;` after which every part is a milestone with a known status, unless a part before it is one too.
 */
function goalFields(f: string[]): { text: string; milestones: string | undefined } {
  const parts = (f[0] ?? '').split(';')
  const isMilestone = (part: string) => goalMilestones(part).length > 0
  const first = f.length > 1 ? -1 : parts.findIndex((_, n) => n > 0 && parts.slice(n).every(isMilestone))
  const isTextAlone = first > 0 && !parts.slice(1, first).some(isMilestone)
  if (!isTextAlone) return { text: f[0] ?? '', milestones: f[1] }

  return { text: parts.slice(0, first).join(';').trim(), milestones: parts.slice(first).join(';') }
}

function stillNeeds(field: string | undefined): { stillNeeds?: string } {
  return field ? { stillNeeds: field } : {}
}

function opOf(key: string, f: string[]): Op | null {
  if (key === 'NOCHANGE' || key === 'UNCHANGED') return { kind: 'none' }
  if (key === 'NEW') {
    const status = openStatus(f[0])

    return status && f[1] ? { kind: 'new', status, name: f[1], text: f[2] ?? '' } : null
  }
  if (key === 'SET') {
    const isDone = statusWord(f[1]) === 'done'
    if (f[0] && isDone) return { kind: 'done', ref: f[0], text: f[2] ?? '', ...stillNeeds(f[3]) }
    const status = openStatus(f[1])

    return f[0] && status ? { kind: 'set', ref: f[0], status, text: f[2] ?? '' } : null
  }
  if (key === 'DONE') return f[0] ? { kind: 'done', ref: f[0], text: f[1] ?? '', ...stillNeeds(f[2]) } : null
  if (key === 'DROP') {
    const into = (f[2] ?? '').replace(/^INTO\s+/i, '').trim()

    return f[0] ? { kind: 'drop', ref: f[0], why: f[1] ?? '', into: into || null } : null
  }
  if (key === 'WAS') return f[0] && f[1] ? { kind: 'was', ref: f[0], text: f[1] } : null
  if (key === 'HEAD') return f[0] ? { kind: 'head', title: f[0], description: f[1] ?? '' } : null
  if (key === 'LINK') return f[0] && f[1] ? { kind: 'link', ref: f[0], subject: f[1] } : null
  if (key === 'GOAL' && (f[0] === '-' || f[0]?.toLowerCase() === 'none')) return { kind: 'no-goal' }
  if (key === 'GOAL') {
    const { text, milestones } = goalFields(f)

    return text ? { kind: 'goal', text, milestones: goalMilestones(milestones) } : null
  }
  if (key === 'RETIRE') return { kind: 'retire', why: f[0] ?? '' }
  if (key === 'MILESTONE') {
    const status = anyStatus(f[0])

    return status && f[1] ? { kind: 'milestone', status, name: f[1], text: f[2] ?? '' } : null
  }
  if (key === 'SERVES') {
    const isNone = f[1] === '-' || f[1]?.toLowerCase() === 'none'

    return f[0] && f[1] ? { kind: 'serves', subject: f[0], milestone: isNone ? null : f[1] } : null
  }
  if (key === 'NEXT') return f[0] ? { kind: 'next', ref: f[0] } : null
  if (key === 'STEP')
    return f[0] && f[2] && f[3] !== undefined
      ? { kind: 'step', ref: f[0], who: f[1] ?? '', work: f[2], next: f[3] }
      : null
  if (key === 'SUGGEST') {
    if (f[0] === '-' || f[0]?.toLowerCase() === 'none') return { kind: 'no-suggest' }
    const steps = (f[2] ?? '').split(';').flatMap(name => name.trim() || [])

    return f[0] ? { kind: 'suggest', text: f[0], evidence: f[1] ?? '', steps } : null
  }
  if (key === 'DECIDED') return f[0] ? { kind: 'decided', what: f[0], why: f[1] ?? '' } : null

  return null
}

/**
 * A NEW line's fields in the order the prompt asks for, `status | name | text`. The model sometimes writes the name
 * first, as `NEW: name | status | text`. The fields are swapped only when the first is not a status and the second is,
 * so a line in the asked-for order reads the same even when its name is a status word.
 */
function newFields(f: string[]): string[] {
  const [first, second, ...rest] = f
  const isNameFirst = anyStatus(first) === null && anyStatus(second) !== null

  return isNameFirst ? [second ?? '', first ?? '', ...rest] : f
}

/**
 * A line's operations. The prompt asks for a NEW line, then a DONE line, for work that started and finished in one
 * exchange, and the model sometimes writes `NEW: done | name | text` in place of the pair. The parser accepts both,
 * and reads that line as a working NEW and a DONE for that name.
 */
function lineOps(key: string, given: string[]): Op[] {
  const f = key === 'NEW' ? newFields(given) : given
  const [status, name, text = '', needs] = f
  const isNewDone = key === 'NEW' && statusWord(status) === 'done'
  if (isNewDone && name) {
    return [
      { kind: 'new', status: 'working', name, text },
      { kind: 'done', ref: name, text, ...stillNeeds(needs) },
    ]
  }
  const op = opOf(key, f)

  return op === null ? [] : [op]
}

/**
 * What the answer says after it takes lines back. A NO CHANGE line cancels every line before it, a correction takes
 * back the lines it corrects, and of several lines that set one subject's standing, only the last counts. A NEW and a
 * DONE for the same name both stay, since writing both is how work that started and finished in one exchange is
 * reported.
 */
function afterRetractions(lines: Line[]): Op[] {
  const lastNone = lines.findLastIndex(line => line.is === 'op' && line.op.kind === 'none')
  const kept = afterCorrections(lines.slice(lastNone + 1))
  const lastStanding = new Map(kept.flatMap((o, n) => (standingRef(o) === null ? [] : [[standingRef(o)!, n] as const])))

  return kept.filter((o, n) => standingRef(o) === null || lastStanding.get(standingRef(o)!) === n)
}

/**
 * Parses the Status call's answer. A line that is not an operation is left out, so a stray line of prose does not
 * throw away the lines around it. A line with a field that is only the word "placeholder" is a draft the model meant
 * to discard, so it is not an operation. Lines the answer takes back are left out too. Null when no line is an operation.
 */
export function parseStatus(text: string | null): StatusAnswer | null {
  const all = (text ?? '').split(NL).flatMap((raw): Line[] => {
    if (CORRECTION.test(raw)) return [{ is: 'correction', text: raw.trim() }]
    const m = LINE.exec(raw.trim())
    const f = fields(m?.[2] ?? '')
    const written = m?.[1] ?? ''
    const keyword = written.toUpperCase().replace(' ', '')
    const isProse = CAPITALS_ONLY.has(keyword) && written !== keyword
    const ops = m && !isProse && !f.some(isPlaceholder) ? lineOps(keyword, f) : []
    return ops.map(op => ({ is: 'op', op, keyword }))
  })
  if (!all.some(line => line.is === 'op')) return null
  const ops = afterRetractions(all)

  return ops.length === 0 ? { kind: 'unchanged' } : { kind: 'ops', ops }
}

/**
 * The prompt that asks the Status call once more about what its answer left out, and which lines of the second answer
 * to add: `keeps` reads each line with the whole second answer. `dropFromFirst`, when given, drops ops from the first
 * answer, reading each with the whole second answer, such as a refused GOAL line the second answer writes again.
 * `finishedFor` is the work it asks about because something ended for it.
 */
export type StatusRetry = {
  prompt: string
  keeps: (op: Op, answer: readonly Op[]) => boolean
  dropFromFirst?: (op: Op, retried: readonly Op[]) => boolean
  finishedFor: readonly FinishedFor[]
}

/**
 * The lines of a retry's answer that `keeps` takes, and each DONE for work a kept NEW line opened. A NEW and a DONE
 * together report work that started and finished in one exchange, so keeping the NEW alone would leave it working.
 */
export function keptRetryOps(retried: readonly Op[], keeps: (op: Op, answer: readonly Op[]) => boolean): Op[] {
  const key = (name: string) => nameKey(clipWords(name, NAME_KEPT))
  const kept = retried.filter(op => keeps(op, retried))
  const opened = new Set(kept.flatMap(op => (op.kind === 'new' ? [key(op.name)] : [])))

  return retried.filter(op => kept.includes(op) || (op.kind === 'done' && opened.has(key(op.ref))))
}

/**
 * The answer to apply after a retry: every line of `first` not dropped by `dropFromFirst`, and the lines of `retry`
 * that `keptRetryOps` takes, so a retry that answers only what it was asked keeps the lines the first answer wrote.
 */
export function withRetryLines(
  first: StatusAnswer,
  retry: StatusAnswer | null,
  keeps: (op: Op, answer: readonly Op[]) => boolean,
  dropFromFirst?: (op: Op, retried: readonly Op[]) => boolean,
): StatusAnswer {
  const retried = retry?.kind === 'ops' ? retry.ops : []
  const added = keptRetryOps(retried, keeps)
  const keptFirst =
    first.kind === 'ops' ? (dropFromFirst ? first.ops.filter(op => !dropFromFirst(op, retried)) : first.ops) : []
  const droppedAny = first.kind === 'ops' && keptFirst.length < first.ops.length
  if (added.length === 0 && !droppedAny) return first
  const ops = [...keptFirst, ...added]

  return ops.length === 0 ? { kind: 'unchanged' } : { kind: 'ops', ops }
}

/**
 * Asks the Status call through `ask`, and once more when the answer holds no operation, as `parseStatus` refuses it.
 * When `retryFor` gives a retry for an answer that parses, the call is asked once more with its prompt, and the lines
 * of the second answer it keeps are added to the first. A call that gives no text is not asked again. Returns the
 * answer to apply, null when none parsed, the text of that answer, the last call's result, and in `unanswered` the work
 * in the retry's `finishedFor` that no question got an answer about: the second call's answer did not parse, or the
 * second call replaced a first answer that did not.
 */
export async function askStatus<T extends { text: string | null }>(
  ask: (prompt: string | null) => Promise<T>,
  retryFor: (answer: StatusAnswer, text: string) => StatusRetry | null = () => null,
): Promise<{ answer: StatusAnswer | null; text: string | null; last: T; unanswered: readonly FinishedFor[] }> {
  const first = await ask(null)
  if (first.text === null) return { answer: null, text: null, last: first, unanswered: [] }
  const answer = parseStatus(first.text)
  if (answer === null) {
    const again = await ask(null)
    const replacement = parseStatus(again.text)
    const unasked = replacement && again.text !== null ? retryFor(replacement, again.text) : null
    return { answer: replacement, text: again.text, last: again, unanswered: unasked?.finishedFor ?? [] }
  }
  const retry = retryFor(answer, first.text)
  if (retry === null) return { answer, text: first.text, last: first, unanswered: [] }
  const again = await ask(retry.prompt)
  const retried = parseStatus(again.text)
  const unmatched = new Map<string, number>()
  for (const op of retried?.kind === 'ops' ? keptRetryOps(retried.ops, retry.keeps) : []) {
    const key = JSON.stringify(op)
    unmatched.set(key, (unmatched.get(key) ?? 0) + 1)
  }
  const kept = (again.text ?? '').split(NL).filter(line => {
    const one = parseStatus(line)
    const keys = one?.kind === 'ops' ? one.ops.map(op => JSON.stringify(op)) : []
    const isAdded = keys.length > 0 && keys.every(key => (unmatched.get(key) ?? 0) > 0)
    if (isAdded) for (const key of keys) unmatched.set(key, (unmatched.get(key) ?? 0) - 1)
    return isAdded
  })

  const merged = withRetryLines(answer, retried, retry.keeps, retry.dropFromFirst)
  const retriedOps = retried?.kind === 'ops' ? retried.ops : []
  const firstLines = first.text.split(NL).filter(line => {
    if (!retry.dropFromFirst) return true
    const one = parseStatus(line)
    return !(one?.kind === 'ops' && one.ops.every(op => retry.dropFromFirst?.(op, retriedOps) ?? false))
  })
  while (kept.length > 0 && firstLines.length > 0 && CORRECTION.test(firstLines.at(-1)!)) firstLines.pop()
  const mergedLines = [...firstLines, ...kept]
  const text = merged.kind === 'unchanged' && mergedLines.length === 0 ? 'NO CHANGE' : mergedLines.join(NL)

  return { answer: merged, text, last: again, unanswered: retried === null ? retry.finishedFor : [] }
}
