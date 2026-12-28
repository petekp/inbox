import { nameKey } from './status-limits'
import type { Op } from './status'

/** An operation and the keyword its line was written with, in capitals, as SET for a SET that writes done. */
type Written = { is: 'op'; op: Op; keyword: string }

/** A line of the answer as the parser reads it: an operation, or a line of prose that starts with "Correction". */
export type Line = Written | { is: 'correction'; text: string }

/**
 * A correction that says only the lines after it apply, as "apply only the following" or "only the lines I mean are
 * the following". "Only the line for s1 was wrong; the following line fixes it" corrects one line. A "final answer"
 * often leaves out lines it did not fix.
 */
const ONLY_FOLLOWING =
  /\bonly\s+the\s+(?:(?:lines?|ones?)\s+)?following\b|\bonly the (?:lines|ones)\b[^.,;:]*\b(?:are|in|from) the following\b/i
const KEYWORDS = 'NEW|SET|DONE|DROP|WAS|HEAD|LINK|GOAL|RETIRE|MILESTONE|SERVES|NEXT|STEP|DECIDED'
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
 * A negation right after the stand verb, which negates the verb, as "stand no more", "hold not" or "apply in no way". A
 * negation further on belongs to another phrase, as "no" in "stand with no other change" or "stand no matter what".
 */
const NEGATION_AFTER_VERB =
  /^\s+(?:not|never|no\s+(?:more|longer)|(?:in|at|by|under)\s+no\s+(?:way|point|time|means|circumstances))\b/i
/**
 * The words that start another part of a clause, whose negation does not reach the phrase in this part, as "and" in
 * "nothing else changes and the lines above stand".
 */
const CONJUNCT_START = /\b(?:and|so|but|though|although|because|since|while|whereas)\b/gi
const IGNORE_VERB = "(?:ignore|disregard|do not apply|don['’]t apply)"
const LINE_MODIFIER = '(?:(?:above|earlier|previous|preceding|prior|other|first|last)\\s+)?'
/** A correction that says to leave out the line a word names, as "do not apply the NEW line". */
const IGNORE_THE_LINE = new RegExp(`\\b${IGNORE_VERB}\\s+(?:the|that|this)\\s+${LINE_MODIFIER}(\\w+)`, 'gi')
/** A correction that says to leave out a line it named before, as "that DONE is wrong. Ignore it." */
const IGNORE_IT = new RegExp(`\\b${IGNORE_VERB}\\s+it\\b`, 'gi')
/** A line a correction names by a word, as "that DONE". */
const NAMED_LINE = new RegExp(`\\b(?:the|that|this)\\s+${LINE_MODIFIER}(\\w+)`, 'gi')

/** The ref of a line that sets where a subject stands, so a later such line for the same subject replaces it. */
export function standingRef(op: Op): string | null {
  return op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' ? op.ref.toLowerCase() : null
}

function isWritten(line: Line): line is Written {
  return line.is === 'op'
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
    case 'step':
      return op.ref.toLowerCase()
    case 'link':
      return `${op.ref} | ${nameKey(op.subject)}`.toLowerCase()
    case 'serves':
      return op.subject.toLowerCase()
    case 'decided':
      return nameKey(op.what) || null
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

/** Whether a keyword names a line: the keyword the line was written with, or DONE for a SET that writes done. */
function names(keyword: string, line: Written): boolean {
  return line.keyword === keyword || (keyword === 'DONE' && line.op.kind === 'done')
}

/**
 * The one line before a correction that it says to leave out, by its keyword, when it names no other keyword. A line
 * a correction says not to leave out is never the one.
 */
function lineLeftOut(before: Written[], correction: string): Op | null {
  const isNegated = (m: RegExpMatchArray) => NEGATION.test(partBefore(correction, m.index ?? 0))
  const byName = Array.from(correction.matchAll(IGNORE_THE_LINE))
  const ignoredByName = byName.filter(m => !isNegated(m))
  const keptByName = byName.filter(isNegated).map(m => m[1] ?? '')
  const lastIgnoreIt = Array.from(correction.matchAll(IGNORE_IT))
    .filter(m => !isNegated(m))
    .at(-1)
  const namedBeforeIt = lastIgnoreIt === undefined ? [] : correction.slice(0, lastIgnoreIt.index).matchAll(NAMED_LINE)
  const ignored = [...ignoredByName, ...namedBeforeIt].map(m => m[1] ?? '')
  const keyword = ignored.find(word => KEYWORD.test(word))
  const named = new Set(correction.match(ANY_KEYWORD)?.filter(word => !keptByName.includes(word)))
  if (keyword === undefined || named.size > 1) return null
  const kept = keptByName.filter(word => KEYWORD.test(word))
  const lines = before.filter(line => names(keyword, line) && !kept.some(word => names(word, line)))

  return lines.length === 1 ? (lines[0]?.op ?? null) : null
}

/** The words of `text`'s clause before `at`, from the start of the part of that clause `at` is in. */
function partBefore(text: string, at: number): string {
  const clause =
    text
      .slice(0, at)
      .split(/[.,;:!?—–]|\s+-\s+/)
      .at(-1) ?? ''
  const starts = Array.from(clause.matchAll(CONJUNCT_START), m => (m.index ?? 0) + m[0].length)

  return clause.slice(starts.at(-1) ?? 0)
}

/**
 * Whether the correction says the earlier lines stand, with no negation that takes the phrase back: one in the part of
 * its clause before the phrase, as "I do not think the lines above stand", one between the lines and the verb, as
 * "the lines above do not stand", or one right after the verb, as "the lines above stand no more".
 */
function saysEarlierLinesStand(correction: string): boolean {
  return EARLIER_LINES_STAND.flatMap(re => Array.from(correction.matchAll(re))).some(m => {
    const at = m.index ?? 0
    const isNegatedBefore = NEGATION.test(partBefore(correction, at)) || NEGATION.test(m[1] ?? '')
    const isNegatedAfter = NEGATION_AFTER_VERB.test(correction.slice(at + m[0].length))

    return !isNegatedBefore && !isNegatedAfter
  })
}

/**
 * The lines before a correction that still stand. A correction that says to leave out a line it names takes it back.
 * Each line after the correction takes back the lines before it that it restates, and all of them take back every
 * line before it when the correction says only they apply and does not say the earlier lines stand.
 */
function keptBefore(before: Written[], correction: string, after: Op[]): Written[] {
  const saysOnlyFollowing = ONLY_FOLLOWING.test(correction)
  const saysEarlierStand = saysEarlierLinesStand(correction)
  const isWholeAnswerAfter = after.length > 0 && saysOnlyFollowing && !saysEarlierStand
  if (isWholeAnswerAfter) return []
  const leftOut = lineLeftOut(before, correction)

  return before.filter(({ op }) => op !== leftOut && !after.some(a => restates(a, op)))
}

/** The operations that stand after each correction in `lines` takes back what it corrects. */
export function afterCorrections(lines: Line[]): Op[] {
  let kept: Written[] = []
  for (const [n, line] of lines.entries()) {
    if (isWritten(line)) {
      kept.push(line)
      continue
    }
    const rest = lines.slice(n + 1)
    const nextCorrection = rest.findIndex(l => !isWritten(l))
    const after = (nextCorrection === -1 ? rest : rest.slice(0, nextCorrection)).filter(isWritten)
    kept = keptBefore(
      kept,
      line.text,
      after.map(({ op }) => op),
    )
  }

  return kept.map(({ op }) => op)
}
