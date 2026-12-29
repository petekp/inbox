import { stem } from './status-limits'

export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** `text` without what `sameText` leaves out: case, outer spaces and the form of its characters. */
export const foldedText = (text: string): string => text.normalize('NFKC').trim().toLowerCase()

export const sameText = (a: string, b: string): boolean => foldedText(a) === foldedText(b)

export const FILLER = new Set([
  'the',
  'and',
  'for',
  'with',
  'use',
  'into',
  'from',
  'that',
  'this',
  'your',
  'you',
  'should',
  'make',
  'add',
  'all',
])

export function keyWords(text: string): Set<string> {
  return new Set(words(text).filter(w => /\p{N}/u.test(w) || (w.length > 2 && !FILLER.has(w))))
}

/**
 * Key words that fit an ask or a finding about anything, so they never tell two apart: question words, verbs of
 * choosing, auxiliaries, words that point at the thing in context, and adverbs of time.
 */
export const GENERIC = new Set([
  'which',
  'what',
  'how',
  'when',
  'where',
  'whether',
  'why',
  'who',
  'pick',
  'choose',
  'select',
  'prefer',
  'want',
  'decide',
  'need',
  'like',
  'are',
  'was',
  'were',
  'been',
  'being',
  'can',
  'could',
  'would',
  'will',
  'shall',
  'might',
  'may',
  'must',
  'does',
  'did',
  'has',
  'have',
  'had',
  'new',
  'current',
  'existing',
  'its',
  'our',
  'their',
  'now',
  'still',
  'also',
  'just',
  'again',
  'already',
  'instead',
  'yet',
])

export const STATES = new Set(['new', 'current', 'existing', 'old', 'previous'])
const QUESTIONS = new Set(['how', 'when', 'where', 'why', 'who', 'whether'])
const PAST = new Set(['was', 'were', 'did', 'had'])
const FUTURE = new Set(['will', 'shall'])

/**
 * Pairs of word groups that tell two asks apart when one ask's own words hold a word from one group and the other's
 * hold a word from the other: "Migrate new accounts to SSO?" and "Migrate existing accounts to SSO?" are two asks.
 */
const CONTRASTS: [ReadonlySet<string>, ReadonlySet<string>][] = [
  [STATES, STATES],
  [QUESTIONS, QUESTIONS],
  [PAST, FUTURE],
]

export function contrasts(x: Set<string>, y: Set<string>): boolean {
  const onlyX = [...x].filter(w => !y.has(w))
  const onlyY = [...y].filter(w => !x.has(w))
  const holds = (own: string[], group: ReadonlySet<string>) => own.some(w => group.has(w))

  return CONTRASTS.some(
    ([one, other]) => (holds(onlyX, one) && holds(onlyY, other)) || (holds(onlyX, other) && holds(onlyY, one)),
  )
}

/**
 * Groups of words that name the same thing in an ask or a finding about code, so swapping one for another keeps the
 * subject. Each word is matched by its stem, so "vanished" counts as "vanish". A group holds only words that mean the
 * same in every context: a pair like "slow" and "laggy" stays out when one can name a different problem.
 */
const SYNONYMS = [
  ['vanish', 'disappear'],
  ['remove', 'delete'],
  ['folder', 'directory', 'directories'],
  ['config', 'configuration'],
]

const MEANING = new Map(SYNONYMS.flatMap(group => group.map(w => [stem(w), stem(group[0]!)])))

/** A word cut to its stem, with a SYNONYMS word replaced by the first word of its group. */
export function meaningOf(word: string): string {
  const s = stem(word)

  return MEANING.get(s) ?? s
}
