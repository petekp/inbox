import type { Closed, ClosedFinding, Item } from '../../types'
import type { Update } from './reply-parse'
import { stem } from './status-limits'
import { namesSubject } from './ask-subject'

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

const FRAMING = new Set('i we a an the should please can could would may shall now'.split(' '))

/** Preserve the order of the targets. Reversing a merge or deployment changes what the answer authorizes. */
function decisionText(ask: string): string {
  const text = ask
    .replace(/\b(?:pull request|pr)\s*#?(?=\d)/gi, '')
    .replace(/\be-mail\b/gi, 'email')
    .replace(/^(?:do you want me to|would you like me to|are you ready to|ready to)\s+/i, '')
  const request = words(text)
    .filter(word => !FRAMING.has(word))
    .join(' ')
    .replace(/^approve (?=\w+ing\b)/, '')
    .replace(/^(.+) be (?:hosted|stored|placed) in (.+)$/, 'host $1 in $2')
    .replace(/^(?:update|editing|updating) /, 'edit ')
    .replace(/^(?:email|mail|emailing|sending) /, 'send ')
    .replace(/^send (.+) (?:by|via) email$/, 'send $1')
    .replace(/^send (.+) to (.+)$/, 'send $2 $1')
    .replace(/^edit (.+) s (.+)$/, 'edit $2 of $1')
    .replace(/^edit (.+) (?:on|in) (.+)$/, 'edit $1 of $2')

  if (!/^(?:which|what) /.test(request)) return request

  return request.replace(/^what /, 'which ').replace(/ (?:pick|choose|use|for|in)\b/g, '')
}

function locationTarget(text: string): string | undefined {
  const where = /^(?:where (?:to )?(?:host |store |put )?|(?:which )?(?:region|location) )(.+)$/.exec(text)

  return where?.[1]?.replace(/ (?:live|go|be hosted|be stored)(?: in)?$/, '')
}

/** A place may be named by the first words of its region code, such as "US East" for "us-east-1". */
function listsPlaces(target: string, places: string[], proposed: string, options: string[]): boolean {
  if (options.length !== 2) return false
  const names = options.map(option => words(option).join(' '))
  const recorded = places.map(option => words(option).join(' '))
  const sharesPlace = names.some(
    name => name.includes(' ') && recorded.some(code => code === name || code.startsWith(name + ' ')),
  )
  if (!sharesPlace) return false

  const name = target.replace(/ bucket$/, '')
  if (!namesSubject(name)) return false
  const isList = (text: string) => text === names.join(' or ') || text === names.toReversed().join(' or ')
  const prefix = /^use (.+) for (.+)$/.exec(proposed)
  const suffix = /^(?:host|locate|place|store|put) (.+) in (.+)$/.exec(proposed)
  const list = prefix?.[1] ?? suffix?.[2]
  const subject = prefix?.[2] ?? suffix?.[1]

  return list !== undefined && isList(list) && subject?.replace(/ bucket$/, '') === name
}

function repeatsRecord(item: Item, candidate: Update['added'][number]): boolean {
  const recorded = decisionText(item.ask)
  const proposed = decisionText(candidate.ask)
  const stemAction = (text: string) => text.replace(/^\w+/, meaningOf)
  if (stemAction(recorded) === stemAction(proposed)) return true
  const target = locationTarget(recorded)

  return (
    target !== undefined &&
    (target === locationTarget(proposed) || listsPlaces(target, item.options, proposed, candidate.options))
  )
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

    return item?.from === 'record' && item.turn === turn ? repeatsRecord(item, a) : restates(i.ask, a.ask)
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
