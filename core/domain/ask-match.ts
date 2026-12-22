import type { Closed, ClosedFinding, Item } from '../../types'
import type { Update } from './reply-parse'
import { stem } from './status-limits'

export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

const folded = (text: string) => text.normalize('NFKC').trim().toLowerCase()

/**
 * The option a recommendation names: the one it is, whatever its case, or else the one whose words all appear in
 * it, the longest when several do. "Symlink into a PATH folder" names "Symlink into PATH". Words alone cannot tell
 * "C#" from "C++", and an option of symbols has none.
 */
export function recommendedOption(options: string[], rec: string | null): string | null {
  if (!rec) return null
  const exact = options.find(option => option === rec) ?? options.find(option => folded(option) === folded(rec))
  if (exact !== undefined) return exact
  const named = new Set(words(rec))
  let best: string | null = null
  for (const option of options) {
    const w = words(option)
    if (w.length > words(best ?? '').length && w.every(x => named.has(x))) best = option
  }
  const label = (text: string) => text.match(/^\s*\(?([a-z]|\d{1,2})\s*[:.)]/i)?.[1]?.toLowerCase()
  const byLabel = /^\s*(?:option\s+)?([a-z]|\d{1,2})\s*[.!]?\s*$/i.exec(rec)?.[1]?.toLowerCase()

  return best ?? (byLabel ? (options.find(o => label(o) === byLabel) ?? null) : null)
}

const QUESTION_WORD = /^\s*(?:what|why|how|which|where|when|who)\b/i

/**
 * Whether an answer to a question is a question back, which leaves the question open. It ends with a question
 * mark and starts with a question word, so "Why not Redis?" asks while "Redis?" and "Sure, why not?" answer.
 */
export function isQuestionBack(answer: string): boolean {
  const text = answer.trim()

  return text.endsWith('?') && QUESTION_WORD.test(text)
}

const FILLER = new Set([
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

export function restates(a: string, b: string): boolean {
  return sharesKeyWords(keyWords(a), keyWords(b)) ?? sameAsk(a, b)
}

/**
 * Whether two sets of key words share most of the smaller set and name the same numbers, or null when either set has
 * fewer than two words, too few to tell.
 */
function sharesKeyWords(x: Set<string>, y: Set<string>): boolean | null {
  const fewer = Math.min(x.size, y.size)
  const shared = [...x].filter(w => y.has(w)).length
  const numbers = (words: Set<string>) =>
    [...words]
      .filter(w => /\p{N}/u.test(w))
      .sort()
      .join(' ')
  if (numbers(x) !== '' && numbers(y) !== '' && numbers(x) !== numbers(y)) return false

  return fewer >= 2 ? shared / fewer >= 0.7 : null
}

/**
 * Key words that fit an ask or a finding about anything, so they never tell two apart: question words, verbs of
 * choosing, auxiliaries, words that point at the thing in context, and adverbs of time.
 */
const GENERIC = new Set([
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

const STATES = new Set(['new', 'current', 'existing', 'old', 'previous'])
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

function contrasts(x: Set<string>, y: Set<string>): boolean {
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
  ['edit', 'update'],
  ['vanish', 'disappear'],
  ['remove', 'delete'],
  ['folder', 'directory', 'directories'],
  ['config', 'configuration'],
]

const MEANING = new Map(SYNONYMS.flatMap(group => group.map(w => [stem(w), stem(group[0]!)])))

/** A word cut to its stem, with a SYNONYMS word replaced by the first word of its group. */
function meaningOf(word: string): string {
  const s = stem(word)

  return MEANING.get(s) ?? s
}

/**
 * Whether `b` repeats `a` with no subject of its own: it restates `a`, the two hold no CONTRASTS, and one of the two
 * has no key word the other lacks, apart from GENERIC words, once both are cut to their stems and SYNONYMS. "Which
 * test runner should we choose?" repeats "Which test runner should we pick?", "Hotkeys vanished in ANSI mode" and
 * "Hotkeys disappear in ANSI mode" repeat "Hotkeys vanish in ANSI mode", and "Add a feature flag to the cache before
 * merging?" repeats "Should I add a feature flag for the new cache?". But "package.json has no engines field" does not
 * repeat "package.json has no license field". GENERIC and CONTRASTS words are matched as written, since `stem` cuts
 * "existing" to "exist" and "will" to "wil".
 */
export function repeatsSubject(a: string, b: string): boolean {
  const x = keyWords(a)
  const y = keyWords(b)
  const stemsOf = (words: Set<string>) => new Set([...words].map(meaningOf))
  const [xStems, yStems] = [stemsOf(x), stemsOf(y)]
  const within = (inner: Set<string>, outer: Set<string>) =>
    [...inner].every(w => GENERIC.has(w) || outer.has(meaningOf(w)))
  const isRestated = sharesKeyWords(xStems, yStems) === true

  return sameAsk(a, b) || (isRestated && !contrasts(x, y) && (within(x, yStems) || within(y, xStems)))
}

/**
 * An open question or task of a session under this one in its fleet: a session it started, or one such a session
 * started, at any depth. `tab` and `terminal` name the Herdr tab and terminal that session runs in. `ask` is cut as the
 * session's summary cuts it: at most its length, ending in "…" when cut.
 */
export type AskBelow = { kind: 'question' | 'task'; ask: string; tab: string; terminal: string }

/**
 * The stems of words a session uses to pass on another session's ask: who asks or waits, and for what. "approving"
 * passes an ask on as "approve" does.
 */
const PASSING_ON = new Set(
  ['ask', 'need', 'wait', 'whether', 'approve', 'approval', 'decide', 'decision', 'answer', 'input'].map(meaningOf),
)

/** The stems of GENERIC, so "picks" fits any ask as "pick" does. */
const GENERIC_STEMS = new Set([...GENERIC].map(meaningOf))

/** `text` cut as a summary cut `cut`, when `cut` ends in "…": to its length, with "…" in place of the rest. */
function cutLike(text: string, cut: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()

  return cut.endsWith('…') && clean.length > cut.length ? `${clean.slice(0, cut.length - 1)}…` : clean
}

/**
 * Whether `ask` repeats `below`'s ask with no subject of its own. Leaving out the words that pass an ask on, PASSING_ON
 * and the words of `below`'s tab and terminal, the two share most key words and hold no CONTRASTS, and every key word
 * of `ask` is in `below`'s ask or is GENERIC, by its stem. So "Herdr Setup asks whether to merge PR 1480" repeats "Merge PR 1480
 * into next now that CI is green?", while "Close PR 1480 and delete its branch?" does not repeat "Close PR 1480?".
 */
function addsNoSubject(below: AskBelow, ask: string): boolean {
  const stemsOf = (words: Set<string>) => new Set([...words].map(meaningOf))
  const naming = stemsOf(keyWords(`${below.tab} ${below.terminal}`))
  const theirs = keyWords(below.ask)
  const mine = new Set(
    [...keyWords(cutLike(ask, below.ask))].filter(w => !PASSING_ON.has(meaningOf(w)) && !naming.has(meaningOf(w))),
  )
  const theirStems = stemsOf(theirs)
  const isRestated = sharesKeyWords(theirStems, stemsOf(mine)) === true

  return (
    isRestated &&
    !contrasts(theirs, mine) &&
    [...mine].every(w => GENERIC.has(w) || GENERIC_STEMS.has(meaningOf(w)) || theirStems.has(meaningOf(w)))
  )
}

/**
 * The ask in `below` that a new question or task repeats, of either kind: first one in the same words, then one it adds
 * no subject to, as `addsNoSubject` says.
 */
export function repeatedBelow(below: readonly AskBelow[], ask: string): AskBelow | undefined {
  return below.find(b => sameAsk(b.ask, cutLike(ask, b.ask))) ?? below.find(b => addsNoSubject(b, ask))
}

export function sameAsk(a: string, b: string): boolean {
  const norm = (s: string) => words(s).join(' ')

  return norm(a) !== '' && norm(a) === norm(b)
}

/** Words that open a condition or a reason, which runs to the end of the ask: "before merging", "now that CI is green". */
const CLAUSE_OPENERS = new Set(['before', 'after', 'once', 'when', 'if', 'because', 'since', 'until', 'while'])
const PREPOSITIONS = new Set(['to', 'into', 'onto', 'in', 'on', 'for', 'with', 'via', 'by', 'from', 'at', 'as'])
const JOINS = new Set(['and', 'or', 'then'])
/** Words of asking, which carry no action or target. "Send" names no way of sending, so "email" beside it does. */
const ASKING = new Set([
  ...GENERIC,
  ...FILLER,
  ...'a an i we me it is be do of s d ok okay ready please approve approval go ahead old previous live send'.split(' '),
])
for (const word of ['when', 'how', 'why', 'who']) ASKING.delete(word)
/** Words for where a thing goes. They add nothing once two questions offer the same places. */
const PLACING = new Set(['host', 'store', 'put', 'place', 'locate', 'region', 'location'].map(meaningOf))

/** What an ask asks for. `subject` maps each word to whether it only stands in a phrase after a preposition. */
type Request = { subject: Map<string, boolean>; phrases: Map<string, Set<string>>; clause: string[] }

function requestOf(ask: string): Request {
  const all = words(ask.replace(/\b(?:pull request|pr)\s*#?(?=\d)/gi, ''))
  const start = all.findIndex(w => !ASKING.has(w) && w !== 'to')
  const request: Request = { subject: new Map(), phrases: new Map(), clause: [] }
  let phrase: string | null = null
  for (const [i, word] of all.entries()) {
    if (start < 0 || i < start) continue
    const opensClause = i > start && (CLAUSE_OPENERS.has(word) || (word === 'now' && all[i + 1] === 'that'))
    if (opensClause) {
      const meanings = all
        .slice(i + 1)
        .filter(w => !ASKING.has(w))
        .map(meaningOf)
      request.clause = [word, ...meanings]
      request.phrases.set(word, new Set(meanings))
      break
    }
    if (JOINS.has(word)) phrase = null
    else if (PREPOSITIONS.has(word)) phrase = word
    else if (!ASKING.has(word)) {
      const meaning = meaningOf(word)
      request.subject.set(meaning, phrase !== null && phrase !== 'with' && request.subject.get(meaning) !== false)
      if (phrase) request.phrases.set(phrase, (request.phrases.get(phrase) ?? new Set()).add(meaning))
    }
  }

  return request
}

const isWithin = (inner: Iterable<string>, outer: { has(word: string): boolean }) => [...inner].every(w => outer.has(w))

/** Whether one preposition leads to different things, as in "Deploy staging to production?" and its reverse. */
function pointsElsewhere(a: Request, b: Request): boolean {
  return [...a.phrases].some(([preposition, x]) => {
    const y = b.phrases.get(preposition)

    return y !== undefined && !(isWithin(x, y) && isWithin(y, x))
  })
}

type Choice = Pick<Item, 'ask' | 'options'>

/** The words of the options an ask lists itself, as "Ireland or US East?" does, or none when it leaves one out. */
function listedOptions({ ask, options }: Choice): Set<string> {
  const text = ` ${words(ask).join(' ')} `
  const isListed = options.length > 1 && options.every(o => text.includes(` ${words(o).join(' ')} `))

  return new Set(isListed ? options.flatMap(words).map(meaningOf) : [])
}

/** Whether both ask to pick from a list and offer one same option. "US East" and "us-east-1" are the same option. */
function offersSameChoice(a: Choice, b: Choice): boolean {
  const isPick = (c: Choice) => /^\W*(?:which|what|where)\b/i.test(c.ask) || listedOptions(c).size > 0
  const names = (c: Choice) => c.options.map(o => `${words(o).join(' ')} `)

  return isPick(a) && isPick(b) && names(a).some(x => names(b).some(y => x.startsWith(y) || y.startsWith(x)))
}

/**
 * Whether `candidate` rewords the request `item` holds. Both name the same action and target in any order, and only
 * one of them may add a condition or a phrase after a preposition: "Merge PR #42 into next?" and "OK to merge #42 now
 * that CI is green?". Any other word only one has makes a new request, as in "Push the fix and open a draft PR?". When
 * both offer the same choice, the options they list don't count, and `candidate` may name less than `item` does.
 */
function rewordsRequest(item: Choice, candidate: Choice): boolean {
  if (contrasts(keyWords(item.ask), keyWords(candidate.ask))) return false
  const [a, b] = [requestOf(item.ask), requestOf(candidate.ask)]
  if (a.clause.length > 0 && b.clause.length > 0)
    for (const r of [a, b]) for (const word of r.clause) r.subject.set(word, false)
  const isSameChoice = offersSameChoice(item, candidate)
  if (isSameChoice)
    for (const [r, c] of [
      [a, item],
      [b, candidate],
    ] as const)
      for (const word of [...listedOptions(c), ...PLACING]) {
        r.subject.delete(word)
        for (const phrase of r.phrases.values()) phrase.delete(word)
      }
  if (a.subject.size === 0 || b.subject.size === 0 || pointsElsewhere(a, b)) return false
  const onlyIn = (r: Request, other: Request) => [...r.subject].filter(([word]) => !other.subject.has(word))
  const [onlyA, onlyB] = [onlyIn(a, b), onlyIn(b, a)]
  const isDetail = (left: [string, boolean][]) => left.every(([, isInPhrase]) => isInPhrase)

  return (onlyB.length === 0 && (isSameChoice || isDetail(onlyA))) || (onlyA.length === 0 && isDetail(onlyB))
}

/**
 * The open item `a` repeats. Items in `sameBatch` came from the same writer and turn as `a` and count as distinct
 * asks, so they match only on the same words or label: "Which license do you prefer?" and "Which Node version do you
 * prefer?" from one dialog are two questions.
 */
export function matchOpen(
  items: (Item | Closed)[],
  a: Update['added'][number],
  sameBatch: ReadonlySet<string> = new Set(),
  turn?: number,
): number {
  const direct = items.findIndex(i => i.id === a.label || sameAsk(i.ask, a.ask))
  if (direct >= 0) return direct

  return items.findIndex(i => {
    if (sameBatch.has(i.id) || i.kind !== a.kind) return false
    const item = 'from' in i ? i : i.item

    return item?.from === 'record' && item.turn === turn ? rewordsRequest(item, a) : restates(i.ask, a.ask)
  })
}

/**
 * The question recorded this turn, without context, that a record with context rewords: the agent's record again after
 * an answer asked for context. It has the same options, and its ask holds every key word of the open one, so a swapped
 * word ("staging" for "production") is a different question. Undefined when none or several match.
 */
export function rewordedQuestion(
  items: Pick<Item, 'id' | 'kind' | 'ask' | 'options' | 'turn' | 'from' | 'context'>[],
  turn: number,
  record: { ask: string; options: string[] },
): (typeof items)[number] | undefined {
  const optionsOf = (options: string[]) =>
    options
      .map(o => words(o).join(' '))
      .toSorted()
      .join('|')
  const same = items.filter(
    i =>
      i.kind === 'question' &&
      i.turn === turn &&
      i.from === 'record' &&
      !i.context &&
      optionsOf(i.options) === optionsOf(record.options) &&
      raisesOnly(record.ask, i.ask),
  )

  return same.length === 1 ? same[0] : undefined
}

/**
 * An ask closed this turn repeats on its label too. An expired one from before can be asked again, as in addAgentItem.
 * An ask closed before the prompt repeats a settled item as `repeatsSettled` says. An ask that raises a finding the
 * person dismissed repeats it too.
 */
export function repeatsClosed(
  closed: Closed[],
  a: Update['added'][number],
  since: number,
  closedFindings: ClosedFinding[] = [],
  turn?: number,
): boolean {
  const isRecent = (c: Closed) => c.at >= since || (c.item?.from === 'record' && c.item.turn === turn)
  const recent = closed.filter(c => isRecent(c) && !isAskedForChoices(c))
  const settled = closed.filter(c => !isRecent(c) && c.how !== 'expired')

  return (
    matchOpen(recent, a, undefined, turn) >= 0 ||
    (a.label !== null && recent.some(c => c.label === a.label)) ||
    settled.some(c => repeatsSettled(c, a)) ||
    dismissedFindingOf(closedFindings, a.ask) !== undefined
  )
}

/**
 * The finding the person dismissed that `ask` raises again: `ask` restates its title and names nothing the title
 * lacks, apart from GENERIC words. "Add tests for the parser?" raises "Missing tests for the parser", but "Add the
 * missing tests for the release script?" does not raise "Missing tests".
 */
export function dismissedFindingOf(closedFindings: ClosedFinding[], ask: string): ClosedFinding | undefined {
  return closedFindings.findLast(f => f.how === 'dismissed' && raisesOnly(f.title, ask))
}

/** Whether `b` restates `a`, holds no CONTRASTS with it, and has no key word `a` lacks, apart from GENERIC words. */
export function raisesOnly(a: string, b: string): boolean {
  const x = keyWords(a)
  const y = keyWords(b)
  const xStems = new Set([...x].map(meaningOf))
  const isRestated = sharesKeyWords(xStems, new Set([...y].map(meaningOf))) === true

  return (
    sameAsk(a, b) || (isRestated && !contrasts(x, y) && [...y].every(w => GENERIC.has(w) || xStems.has(meaningOf(w))))
  )
}

/** The answer the inbox model offers when an ask names no choices. It asks for the same question again, with them. */
const LIST_CHOICES = 'List the choices'

export function isAskedForChoices(c: Closed): boolean {
  return c.how === 'answered' && c.outcome.trim().toLowerCase() === LIST_CHOICES.toLowerCase()
}

/**
 * An answered question repeats only in the same words or label: a follow-up shares its words but asks something new,
 * as "Which cache size should the product API use?" after "Which cache should the product API use?". A dismissed or
 * handled item repeats in other words too, as `repeatsSubject` says: "Which engines should package.json use?" does not
 * repeat "Which license should package.json use?". A question answered with LIST_CHOICES repeats nothing.
 */
export function repeatsSettled(c: Closed, a: Update['added'][number]): boolean {
  if (isAskedForChoices(c)) return false
  if (c.how === 'answered') return c.id === a.label || sameAsk(c.ask, a.ask)

  return c.id === a.label || sameAsk(c.ask, a.ask) || (c.kind === a.kind && repeatsSubject(c.ask, a.ask))
}
