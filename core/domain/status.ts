import type { SubjectStatus } from '../../types'
import { NL, OPEN_STATUSES, STATUSES, nameKey } from './status-limits'
import type { OpenStatus } from './status-limits'

/** One line of the Status call's answer. */
export type Op =
  | { kind: 'none' }
  | { kind: 'new'; status: OpenStatus; name: string; text: string }
  | { kind: 'set'; ref: string; status: OpenStatus; text: string }
  | { kind: 'done'; ref: string; text: string }
  | { kind: 'drop'; ref: string; why: string; into: string | null }
  | { kind: 'was'; ref: string; text: string }
  | { kind: 'head'; title: string; description: string }
  /** `ref` is a running child's id or an open ask's id. `subject` may name a milestone. */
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
  /** The goal offered to the person while none runs, or null for none. */
  | { kind: 'suggest'; text: string | null }

/** A milestone as a GOAL line writes it: its status, its name, and where it stands, which is empty when the line gives none. */
type GoalMilestone = { status: SubjectStatus; name: string; text: string }

/** A line of the answer as the parser reads it: an operation, or a line of prose that starts with "Correction". */
type Line = Op | { kind: 'correction'; text: string }

/** What the Status call answered: nothing to change, or the changes to make. */
export type StatusAnswer = { kind: 'unchanged' } | { kind: 'ops'; ops: Op[] }

const LINE =
  /^\s*[-*]?\s*(NO CHANGE|NOCHANGE|UNCHANGED|NEW|SET|DONE|DROP|WAS|HEAD|LINK|GOAL|RETIRE|MILESTONE|SERVES|NEXT|SUGGEST)\s*(?::\s*(.*))?$/i

const CORRECTION = /^\W*correction\b/i
/** A correction that says only the lines after it apply. A "final answer" often leaves out lines it did not fix. */
const ONLY_FOLLOWING = /\bonly\b[^.]*\bfollowing\b/i
/** A correction that tells the reader to leave a line out. */
const TAKES_BACK = /\b(ignore|disregard|do not apply|don't apply)\b/i
/** An operation's keyword, as a correction names the line it takes back. Lower case, it is the operation's kind. */
const KEYWORD = /\b(NEW|SET|DONE|DROP|WAS|HEAD|LINK|GOAL|RETIRE|MILESTONE|SERVES|NEXT|SUGGEST)\b/g

function fields(value: string): string[] {
  return value.split('|').map(f => f.trim())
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

function opOf(key: string, f: string[]): Op | null {
  if (key === 'NOCHANGE' || key === 'UNCHANGED') return { kind: 'none' }
  if (key === 'NEW') {
    const status = openStatus(f[0])

    return status && f[1] ? { kind: 'new', status, name: f[1], text: f[2] ?? '' } : null
  }
  if (key === 'SET') {
    const isDone = statusWord(f[1]) === 'done'
    if (f[0] && isDone) return { kind: 'done', ref: f[0], text: f[2] ?? '' }
    const status = openStatus(f[1])

    return f[0] && status ? { kind: 'set', ref: f[0], status, text: f[2] ?? '' } : null
  }
  if (key === 'DONE') return f[0] ? { kind: 'done', ref: f[0], text: f[1] ?? '' } : null
  if (key === 'DROP') {
    const into = (f[2] ?? '').replace(/^INTO\s+/i, '').trim()

    return f[0] ? { kind: 'drop', ref: f[0], why: f[1] ?? '', into: into || null } : null
  }
  if (key === 'WAS') return f[0] && f[1] ? { kind: 'was', ref: f[0], text: f[1] } : null
  if (key === 'HEAD') return f[0] ? { kind: 'head', title: f[0], description: f[1] ?? '' } : null
  if (key === 'LINK') return f[0] && f[1] ? { kind: 'link', ref: f[0], subject: f[1] } : null
  if (key === 'GOAL') return f[0] ? { kind: 'goal', text: f[0], milestones: goalMilestones(f[1]) } : null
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
  if (key === 'SUGGEST') {
    const isNone = f[0] === '-' || f[0]?.toLowerCase() === 'none'

    return f[0] ? { kind: 'suggest', text: isNone ? null : f[0] } : null
  }

  return null
}

/** The ref of a line that sets where a subject stands, so a later such line for the same subject replaces it. */
function standingRef(op: Op): string | null {
  return op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' ? op.ref.toLowerCase() : null
}

function isOp(line: Line): line is Op {
  return line.kind !== 'correction'
}

/** What a line changes. Lines of one kind with the same target change the same thing. */
function target(op: Op): string | null {
  switch (op.kind) {
    case 'none':
      return null
    case 'new':
    case 'milestone':
      return nameKey(op.name)
    case 'set':
    case 'done':
    case 'drop':
    case 'was':
    case 'link':
      return op.ref.toLowerCase()
    case 'serves':
      return op.subject.toLowerCase()
    default:
      return ''
  }
}

/**
 * Whether `later` restates `earlier`: it changes the same thing, or it is a NEW that adds again a subject `earlier`
 * sets the standing of by name.
 */
function restates(later: Op, earlier: Op): boolean {
  const isSameKind = later.kind === earlier.kind || (standingRef(later) !== null && standingRef(earlier) !== null)
  if (isSameKind) return target(later) !== null && target(later) === target(earlier)
  const ref = standingRef(earlier)

  return later.kind === 'new' && ref !== null && nameKey(ref) !== '' && nameKey(ref) === nameKey(later.name)
}

/**
 * The lines before a correction that still stand. When lines follow the correction, each takes back the lines before
 * it that it restates, and all of them take back every line before it when the correction says only they apply. With no line after it, a correction that says to ignore a line takes back the one line of the kind it names.
 */
function keptBefore(before: Op[], correction: string, after: Op[]): Op[] {
  if (after.length > 0 && ONLY_FOLLOWING.test(correction)) return []
  if (after.length > 0) return before.filter(o => !after.some(a => restates(a, o)))
  const kinds = new Set((correction.match(KEYWORD) ?? []).map(k => k.toLowerCase()))
  const named = before.filter(o => kinds.has(o.kind))
  const isOneLineNamed = TAKES_BACK.test(correction) && kinds.size === 1 && named.length === 1

  return isOneLineNamed ? before.filter(o => !named.includes(o)) : before
}

/** The operations that stand after each correction in `lines` takes back what it corrects. */
function afterCorrections(lines: Line[]): Op[] {
  let kept: Op[] = []
  for (const [n, line] of lines.entries()) {
    if (isOp(line)) {
      kept.push(line)
      continue
    }
    const rest = lines.slice(n + 1)
    const nextCorrection = rest.findIndex(l => !isOp(l))
    const after = (nextCorrection === -1 ? rest : rest.slice(0, nextCorrection)).filter(isOp)
    kept = keptBefore(kept, line.text, after)
  }

  return kept
}

/**
 * What the answer says after it takes lines back. A NO CHANGE line cancels every line before it, a correction takes
 * back the lines it corrects, and of several lines that set one subject's standing, only the last counts. A NEW and a
 * DONE for the same name both stay, since writing both is how work that started and finished in one exchange is
 * reported.
 */
function afterRetractions(lines: Line[]): Op[] {
  const lastNone = lines.findLastIndex(o => o.kind === 'none')
  const kept = afterCorrections(lines.slice(lastNone + 1))
  const lastStanding = new Map(kept.flatMap((o, n) => (standingRef(o) === null ? [] : [[standingRef(o)!, n] as const])))

  return kept.filter((o, n) => standingRef(o) === null || lastStanding.get(standingRef(o)!) === n)
}

/**
 * Parses the Status call's answer. A line that is not an operation is left out, so a stray line of prose does not
 * throw away the lines around it. Lines the answer takes back are left out too. Null when no line is an operation.
 */
export function parseStatus(text: string | null): StatusAnswer | null {
  const all = (text ?? '').split(NL).flatMap((raw): Line[] => {
    if (CORRECTION.test(raw)) return [{ kind: 'correction', text: raw.trim() }]
    const m = LINE.exec(raw.trim())
    const op = m ? opOf(m[1]!.toUpperCase().replace(' ', ''), fields(m[2] ?? '')) : null
    return op === null ? [] : [op]
  })
  if (!all.some(isOp)) return null
  const ops = afterRetractions(all)

  return ops.length === 0 ? { kind: 'unchanged' } : { kind: 'ops', ops }
}

/** The prompt that asks the Status call once more about what its answer left out, and which lines of the second answer to add. */
export type StatusRetry = { prompt: string; keeps: (op: Op) => boolean }

/**
 * The answer to apply after a retry: every line of `first`, and the lines of `retry` that `keeps` takes, so a retry
 * that answers only what it was asked keeps the lines the first answer wrote.
 */
export function withRetryLines(
  first: StatusAnswer,
  retry: StatusAnswer | null,
  keeps: (op: Op) => boolean,
): StatusAnswer {
  const added = retry?.kind === 'ops' ? retry.ops.filter(keeps) : []
  if (added.length === 0) return first

  return { kind: 'ops', ops: [...(first.kind === 'ops' ? first.ops : []), ...added] }
}

/**
 * Asks the Status call through `ask`, and once more when the answer holds no operation, as `parseStatus` refuses it.
 * When `retryFor` gives a retry for an answer that parses, the call is asked once more with its prompt, and the lines
 * of the second answer it keeps are added to the first. A call that gives no text is not asked again. Returns the
 * answer to apply, null when none parsed, the text of that answer, and the last call's result.
 */
export async function askStatus<T extends { text: string | null }>(
  ask: (prompt: string | null) => Promise<T>,
  retryFor: (answer: StatusAnswer, text: string) => StatusRetry | null = () => null,
): Promise<{ answer: StatusAnswer | null; text: string | null; last: T }> {
  const first = await ask(null)
  if (first.text === null) return { answer: null, text: null, last: first }
  const answer = parseStatus(first.text)
  if (answer === null) {
    const again = await ask(null)
    return { answer: parseStatus(again.text), text: again.text, last: again }
  }
  const retry = retryFor(answer, first.text)
  if (retry === null) return { answer, text: first.text, last: first }
  const again = await ask(retry.prompt)
  const retried = parseStatus(again.text)
  const unmatched = new Map<string, number>()
  for (const op of retried?.kind === 'ops' ? retried.ops.filter(retry.keeps) : []) {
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

  return { answer: withRetryLines(answer, retried, retry.keeps), text: [first.text, ...kept].join(NL), last: again }
}
