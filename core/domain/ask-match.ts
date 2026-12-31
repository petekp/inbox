import type { Closed, ClosedFinding, Item, Ledger } from '../../types'
import type { Update } from './reply-parse'
import { rewordsRequest } from './ask-request'
import { contrasts, GENERIC, keyWords, meaningOf, words } from './ask-words'
import { choicesOf } from './question-points'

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

export function restates(a: string, b: string): boolean {
  return sharesKeyWords(keyWords(a), keyWords(b)) ?? sameAsk(a, b)
}

/**
 * Whether two sets of key words share most of the smaller set and name the same numbers, or null when either set has
 * fewer than two words, too few to tell.
 */
function sharesKeyWords(x: Set<string>, y: Set<string>): boolean | null {
  const fewer = Math.min(x.size, y.size)
  let shared = 0
  for (const w of x) if (y.has(w)) shared += 1
  const isTooFewShared = fewer >= 2 && shared / fewer < 0.7
  if (isTooFewShared) return false
  const numbers = (words: Set<string>) =>
    [...words]
      .filter(w => /\p{N}/u.test(w))
      .sort()
      .join(' ')
  if (numbers(x) !== '' && numbers(y) !== '' && numbers(x) !== numbers(y)) return false

  return fewer >= 2 ? true : null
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
export const repeatsSubject = (a: string, b: string): boolean => isSameSubject(subjectOf(a), subjectOf(b))

/** The words of a text that `isSameSubject` compares, for a caller that compares one text with many. */
export type Subject = { readonly said: string; readonly words: Set<string>; readonly stems: Set<string> }

export function subjectOf(text: string): Subject {
  const found = keyWords(text)

  return { said: words(text).join(' '), words: found, stems: new Set([...found].map(meaningOf)) }
}

/** Whether two texts repeat one subject, as `repeatsSubject` says. */
export function isSameSubject(x: Subject, y: Subject): boolean {
  if (x.said !== '' && x.said === y.said) return true
  if (sharesKeyWords(x.stems, y.stems) !== true || contrasts(x.words, y.words)) return false
  const within = (inner: Subject, outer: Subject) =>
    [...inner.words].every(w => GENERIC.has(w) || outer.stems.has(meaningOf(w)))

  return within(x, y) || within(y, x)
}

/**
 * An open question or task of a session under this one in its fleet: a session it started, or one such a session
 * started, at any depth. `tab` and `terminal` name the Herdr tab and terminal that session runs in. `ask` is cut as the
 * session's summary cuts it: at most its length, ending in "…" when cut. `mayHaveEnded` says that nothing could tell
 * whether the session still runs.
 */
export type AskBelow = {
  kind: 'question' | 'task'
  ask: string
  tab: string
  terminal: string
  mayHaveEnded?: true
}

/** The running sessions under one: their open questions and tasks, and the repository of each, as `Place.repo` has it. */
export type SessionsBelow = { asks: readonly AskBelow[]; repos: readonly string[] }

export const NO_SESSIONS_BELOW: SessionsBelow = { asks: [], repos: [] }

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
 * an answer asked for context. It has the same options or points, and its ask holds every key word of the open one, so a swapped
 * word ("staging" for "production") is a different question. Undefined when none or several match.
 */
export function rewordedQuestion(
  items: Pick<Item, 'id' | 'kind' | 'ask' | 'options' | 'points' | 'turn' | 'from' | 'context'>[],
  turn: number,
  record: Pick<Item, 'ask' | 'options' | 'points'>,
): (typeof items)[number] | undefined {
  const choicesKey = (item: Pick<Item, 'options' | 'points'>) =>
    choicesOf(item)
      .map(o => words(o).join(' '))
      .toSorted()
      .join('|')
  const same = items.filter(
    i =>
      i.kind === 'question' &&
      i.turn === turn &&
      i.from === 'record' &&
      !i.context &&
      choicesKey(i) === choicesKey(record) &&
      raisesOnly(record.ask, i.ask),
  )

  return same.length === 1 ? same[0] : undefined
}

/**
 * An ask closed this turn repeats on its label too. An expired one from before can be asked again, as in addAgentItem.
 * An ask closed before the prompt repeats a settled item as `repeatsSettled` says, and so does a dismissed one the
 * agent did not record this turn. An ask that raises a finding the person dismissed repeats it too.
 */
export function repeatsClosed(
  closed: Closed[],
  a: Update['added'][number],
  since: number,
  closedFindings: ClosedFinding[] = [],
  turn?: number,
): boolean {
  const isRecent = (c: Closed) => {
    const isRecordedNow = c.item?.from === 'record' && c.item.turn === turn

    return isRecordedNow ? c.at >= since || c.how !== 'answered' : c.at >= since && c.how !== 'dismissed'
  }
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

/** Words that ask without saying what for. Any other word can make a different request, as "again" and "all" do. */
const PLAIN_ASKING = new Set(
  `a an the i we you me my our your its their this that these those which what whether should shall can could would will
may might must do does is are be want need like prefer pick choose select decide please ok okay now just also to into
onto in on of for with it use`.split(/\s+/),
)
/** Phrases that ask for a yes and say nothing of the request. "Ready" elsewhere does, as in "Mark the PR as ready?". */
const ASKS_FOR_YES =
  /^\W*(?:(?:is it|are you|do i have your)\s+)?(?:ready|happy|good|fine|ok|okay|approval)\s+(?:(?:for|with) me(?:\s+to)?|to)\s|\bgo ahead(?:\s+(?:and|with))?\b|\bproceed with\b/gi
/** "Go with" as choosing. Written with a capital inside an ask, "Go" is the language. */
const GOES_WITH = /\bgo with\b|^\W*Go with\b/g
/** A reason an ask gives, which limits nothing. A dropped "after the backup" would widen the request. */
const REASON = /\s(?:now that|because)\s+([^,;:]+)$/i
const MERGE_TARGET = /\binto\s+(?:the\s+)?[\w./-]+(?:\s+branch)?/i
/** The merge a PR's own work ends in. Any other verb, as "before wiping", can name an action of its own. */
const BEFORE_MERGING = /\s(before\s+merging)\W*$/i
/**
 * A clause at the end of an ask that waits for passing checks, as "once CI is green". Any other state can come from an
 * action of its own, as "once the database is wiped" and "after the wipe is ready" do, so it stays in the request.
 */
const GREEN_CLAUSE =
  /\s(?:after|once|when|if|since|because|now that)\s+((?!(?:no|not|none|nothing|neither|few|some|only)\b)(?:(?:the|this|that|its|our|your|all)\s+)?(?:[^\s,;:]+\s+){1,2}(?:is|are)\s+green)\W*$/i
/** Clauses that ask for nothing more when a later ask adds one. */
const ADDS_NO_REQUEST = [BEFORE_MERGING, GREEN_CLAUSE]
/** Words that can carry a second action or a target, so a clause holding one is read as part of the request. */
const CARRIES_MORE = /\b(?:and|or|then|to|into|onto|in|on|for|with|from|at)\b/i

/** `ask` without the words that only ask for a yes, and with one way to write a pull request: "PR", or "#212". */
const requestText = (ask: string) =>
  ask
    .replace(ASKS_FOR_YES, ' ')
    .replace(GOES_WITH, ' ')
    .replace(/\busing\b/gi, 'with')
    .replace(/\bpull request(s?)\b/gi, 'PR$1')
    .replace(/\bPRs?\s*#?(?=\d)/gi, '#')

/** `text` without the clause `opener` finds at its end, unless that clause can carry more of the request. */
function withoutClause(text: string, opener: RegExp): string {
  const clause = opener.exec(text)

  return clause && !CARRIES_MORE.test(clause[1] ?? '') ? text.slice(0, clause.index) : text
}

/** `dismissed` without the branch it merges into, when `candidate` merges a numbered PR and names no branch. */
function withoutMergeTarget(dismissed: string, candidate: string): string {
  const isMergeOfPr = [dismissed, candidate].every(text => /\bmerge\b/i.test(text) && /#\d/.test(text))

  return isMergeOfPr && !MERGE_TARGET.test(candidate) ? dismissed.replace(MERGE_TARGET, ' ') : dismissed
}

const tellingWords = (text: string) =>
  new Set(
    words(text)
      .filter(w => !PLAIN_ASKING.has(w))
      .map(meaningOf),
  )

/**
 * Whether `a` asks for what the person dismissed as `c`, no more and no less. A request hidden by mistake costs more
 * than one shown twice, so each telling word of one must be in the other: "Deploy the API to production?" does not
 * repeat "Deploy the API?", and "Delete the logs?" does not repeat "Delete the old logs?". `a` may still name `c`'s own
 * options, end with an ADDS_NO_REQUEST clause `c` lacks, as "once CI is green", or leave out `c`'s reason or the branch
 * a numbered PR merges into, since the number names the same PR.
 */
function repeatsDismissed(c: Closed, a: Update['added'][number]): boolean {
  if (c.kind !== a.kind) return false
  const options = c.item?.options ?? []
  const again = requestText(a.ask)
  const first = withoutMergeTarget(withoutClause(requestText(c.ask), REASON), again)
  const dismissed = tellingWords(first)
  const known = new Set([...dismissed, ...tellingWords(options.join(' '))])
  const candidate = tellingWords(again)
  const isWhole = [...dismissed].every(w => candidate.has(w))
  const request = ADDS_NO_REQUEST.reduce(withoutClause, again)
  const addsNothing = [...tellingWords(request)].every(w => known.has(w))

  return isWhole && addsNothing && rewordsRequest({ ask: first, options }, { ...a, ask: again })
}

/**
 * An answered question repeats only in the same words or label: a follow-up shares its words but asks something new,
 * as "Which cache size should the product API use?" after "Which cache should the product API use?". A dismissed item
 * repeats in other words too, as `repeatsDismissed` says, and a handled one as `repeatsSubject` says: "Which engines
 * should package.json use?" does not repeat "Which license should package.json use?". A question answered with
 * LIST_CHOICES repeats nothing.
 */
export function repeatsSettled(c: Closed, a: Update['added'][number]): boolean {
  if (isAskedForChoices(c)) return false
  if (c.id === a.label || sameAsk(c.ask, a.ask)) return true
  if (c.how === 'answered') return false

  return c.how === 'dismissed' ? repeatsDismissed(c, a) : c.kind === a.kind && repeatsSubject(c.ask, a.ask)
}

function optionsKey(options: readonly string[]): string {
  return options
    .map(o => o.trim().toLowerCase())
    .toSorted()
    .join('\n')
}

/**
 * The closed item or dismissed finding that `candidate` asks again, which a new record may not do. The user brings a
 * dismissed one back by asking for it, and the agent then records it by its id. An item that expired or that the agent closed may be asked again. So may one the inbox closed when
 * `candidate` gives other options or points and the outcome picked none of the old or new ones, as when the user put off a
 * placeholder question until a concrete one came.
 */
export function settledRepeatOf(
  ledger: Pick<Ledger, 'closed' | 'closedFindings'>,
  candidate: Update['added'][number] & Pick<Item, 'points'>,
): Closed | ClosedFinding | undefined {
  const isPutOff = (c: Closed) => {
    const before = c.item ? choicesOf(c.item) : []
    const now = choicesOf(candidate)
    const isOtherChoice = now.length > 0 && optionsKey(now) !== optionsKey(before)

    return isOtherChoice && recommendedOption([...before, ...now], c.outcome) === null
  }
  const isAskable = (c: Closed) => c.how === 'expired' || c.how === 'claude' || (c.how === 'update' && isPutOff(c))

  return (
    ledger.closed.findLast(c => !isAskable(c) && repeatsSettled(c, candidate)) ??
    dismissedFindingOf(ledger.closedFindings, candidate.ask)
  )
}
