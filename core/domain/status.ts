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

const CORRECTION = /^\W*corrections?\b/i
/**
 * A correction that says only the lines after it apply, as "apply only the following" or "only the lines I mean are
 * the following". "Only the line for s1 was wrong; the following line fixes it" corrects one line. A "final answer"
 * often leaves out lines it did not fix.
 */
const ONLY_FOLLOWING =
  /\bonly\s+the\s+(?:(?:lines?|ones?)\s+)?following\b|\bonly the (?:lines|ones)\b[^.,;:]*\b(?:are|in|from) the following\b/i
const KEYWORDS = 'NEW|SET|DONE|DROP|WAS|HEAD|LINK|GOAL|RETIRE|MILESTONE|SERVES|NEXT|SUGGEST'
const ANY_KEYWORD = new RegExp(`\\b(?:${KEYWORDS})\\b`, 'g')
/** A keyword as an answer writes it, in capitals, so the word in "the next line" is not one. */
const KEYWORD = new RegExp(`^(?:${KEYWORDS})$`)
/** An earlier line or lines as a correction names them, as "the lines above" or "the earlier DONE". */
const EARLIER_LINES = [
  `(?:lines?|everything|all|${KEYWORDS})\\s+(?:above|before)(?:\\s+(?:this(?:\\s+correction)?|it))?`,
  `(?:above|earlier|previous|preceding|prior|other)\\s+(?:lines?|ones|${KEYWORDS})`,
  'the\\s+above',
].join('|')
/** The words between the earlier lines and the verb that says they stand, as "still", "should" or "do not". */
const AUXILIARIES = `((?:\\s+(?:all|still|also|should|must|do|does|not|never|no\\s+longer|\\w+n['’]t))*)`
/** A subject the stand verb follows after a predicate that affirms it, as "the DONE above is not wrong and still stands". */
const PREDICATE_AND = '(?:\\s+(?:is|are)\\s+(?:not\\s+wrong|right|correct|fine|accurate|valid)\\s+and)?'
/**
 * The phrases that say the earlier lines stand, as "the lines above stand", "the rest still holds" or "keep the DONE
 * above". "The rest is unchanged" and "the others remain open" may be about subjects, so they do not count. The
 * group holds the words before the verb, where a negation such as "do not" takes the phrase back.
 */
const EARLIER_LINES_STAND = [
  `\\b(?:${EARLIER_LINES}|the\\s+rest)${PREDICATE_AND}${AUXILIARIES}\\s+(?:stands?|holds?|appl(?:y|ies))\\b`,
  `\\b(?:${EARLIER_LINES})${AUXILIARIES}\\s+(?:is|are|remains?|stays?)\\s+(?:still\\s+)?(?:unchanged|right|correct|valid|kept)\\b`,
  `\\bkeep()\\s+(?:(?:all|the)\\s+)*(?:${EARLIER_LINES})\\b`,
].map(source => new RegExp(source, 'gi'))
const NEGATION = /\b(?:no|not|none|neither|never|nothing|nor)\b|n['’]t\b/i
/**
 * The words that start another part of a clause, whose negation does not reach the phrase in this part, as "and" in
 * "nothing else changes and the lines above stand".
 */
const CONJUNCT_START = /\b(?:and|so|but|though|although|because|since|while|whereas)\b/gi
const IGNORE_VERB = "(?:ignore|disregard|do not apply|don't apply)"
/** A correction that says to leave out the line a word names, as "do not apply the NEW line". */
const IGNORE_THE_LINE = new RegExp(`\\b${IGNORE_VERB}\\s+(?:the|that|this)\\s+(\\w+)`, 'gi')
/** A correction that says to leave out a line it named before, as "that DONE is wrong. Ignore it." */
const IGNORE_IT = new RegExp(`\\b${IGNORE_VERB}\\s+it\\b`, 'gi')
/** A line a correction names by a word, as "that DONE". */
const NAMED_LINE = /\b(?:the|that|this)\s+(\w+)/gi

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

/**
 * What a line changes, or null when no other line can restate it. A LINK's target is its ask or child and its
 * subject, since the links of one ask add up.
 */
function target(op: Op): string | null {
  switch (op.kind) {
    case 'none':
      return null
    case 'new':
    case 'milestone':
      return nameKey(op.name) || null
    case 'set':
    case 'done':
    case 'drop':
    case 'was':
      return op.ref.toLowerCase()
    case 'link':
      return `${op.ref} | ${nameKey(op.subject)}`.toLowerCase()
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
  const refKey = ref === null ? '' : nameKey(ref)
  const isNewForNamedSubject = later.kind === 'new' && refKey !== '' && refKey === nameKey(later.name)

  return isNewForNamedSubject
}

/**
 * The one line before a correction that it says to leave out, by its keyword, when it names no other keyword. A SET
 * that writes done is a DONE.
 */
function lineLeftOut(before: Op[], correction: string): Op | null {
  const isNegated = (m: RegExpMatchArray) => NEGATION.test(partBefore(correction, m.index ?? 0))
  const byName = Array.from(correction.matchAll(IGNORE_THE_LINE))
  const ignoredByName = byName.filter(m => !isNegated(m))
  const keptByName = byName.filter(isNegated).map(m => m[1] ?? '')
  const lastIgnoreIt = Array.from(correction.matchAll(IGNORE_IT))
    .filter(m => !isNegated(m))
    .at(-1)
  const namedBeforeIt = lastIgnoreIt === undefined ? [] : correction.slice(0, lastIgnoreIt.index).matchAll(NAMED_LINE)
  const ignored = [...ignoredByName, ...namedBeforeIt].map(m => m[1] ?? '')
  const keyword = ignored.find(word => KEYWORD.test(word))?.toLowerCase()
  const named = new Set(correction.match(ANY_KEYWORD)?.filter(word => !keptByName.includes(word)))
  if (keyword === undefined || named.size > 1) return null
  const kinds: string[] = keyword === 'set' ? ['set', 'done'] : [keyword]
  const lines = before.filter(o => kinds.includes(o.kind))

  return lines.length === 1 ? (lines[0] ?? null) : null
}

/** The words of `text`'s clause before `at`, from the start of the part of that clause `at` is in. */
function partBefore(text: string, at: number): string {
  const clause =
    text
      .slice(0, at)
      .split(/[.,;:]/)
      .at(-1) ?? ''
  const starts = Array.from(clause.matchAll(CONJUNCT_START), m => (m.index ?? 0) + m[0].length)

  return clause.slice(starts.at(-1) ?? 0)
}

/** The words of `text`'s clause from `at` to the end of the part of that clause `at` is in. */
function partAfter(text: string, at: number): string {
  const clause = text.slice(at).split(/[.,;:]/)[0] ?? ''

  return clause.slice(0, clause.search(CONJUNCT_START) === -1 ? undefined : clause.search(CONJUNCT_START))
}

/**
 * Whether the correction says the earlier lines stand, with no negation in the part of its clause the phrase is in:
 * before it, as "I do not think the lines above stand", between them and the verb, as "the lines above do not
 * stand", or after it, as "the lines above stand no more".
 */
function saysEarlierLinesStand(correction: string): boolean {
  return EARLIER_LINES_STAND.flatMap(re => Array.from(correction.matchAll(re))).some(m => {
    const at = m.index ?? 0
    const around = [partBefore(correction, at), m[1] ?? '', partAfter(correction, at + m[0].length)]

    return !around.some(words => NEGATION.test(words))
  })
}

/**
 * The lines before a correction that still stand. A correction that says to leave out a line it names takes it back.
 * Each line after the correction takes back the lines before it that it restates, and all of them take back every
 * line before it when the correction says only they apply and does not say the earlier lines stand.
 */
function keptBefore(before: Op[], correction: string, after: Op[]): Op[] {
  const saysOnlyFollowing = ONLY_FOLLOWING.test(correction)
  const saysEarlierStand = saysEarlierLinesStand(correction)
  const isWholeAnswerAfter = after.length > 0 && saysOnlyFollowing && !saysEarlierStand
  if (isWholeAnswerAfter) return []
  const leftOut = lineLeftOut(before, correction)

  return before.filter(o => o !== leftOut && !after.some(a => restates(a, o)))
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
 * throw away the lines around it. A line with a field that is only the word "placeholder" is a draft the model meant
 * to discard, so it is not an operation. Lines the answer takes back are left out too. Null when no line is an operation.
 */
export function parseStatus(text: string | null): StatusAnswer | null {
  const all = (text ?? '').split(NL).flatMap((raw): Line[] => {
    if (CORRECTION.test(raw)) return [{ kind: 'correction', text: raw.trim() }]
    const m = LINE.exec(raw.trim())
    const f = fields(m?.[2] ?? '')
    const op = m && !f.some(isPlaceholder) ? opOf(m[1]!.toUpperCase().replace(' ', ''), f) : null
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
