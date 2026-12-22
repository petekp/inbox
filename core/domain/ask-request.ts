import type { Item } from '../../types'
import { contrasts, FILLER, GENERIC, keyWords, meaningOf, STATES, words } from './ask-words'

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
/** Words ASKING leaves out of a request that still tell two apart when each ask has its own: "old" and "live" keys. */
const QUALIFIERS = new Set([...STATES, 'live', 'all'].map(meaningOf))
const ACTIONS_LEFT_OUT = new Set(['approve', 'send'].map(meaningOf))
/** Words for where a thing goes. They add nothing once two questions offer the same places. */
const PLACING = new Set(['host', 'store', 'put', 'place', 'locate', 'region', 'location'].map(meaningOf))

/** `meaningOf`, with "update" read as "edit". Only a request recorded on the same prompt is compared this way. */
const actionOf = (word: string) => (meaningOf(word) === meaningOf('update') ? 'edit' : meaningOf(word))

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
      const meaning = actionOf(word)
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

/** Whether each ask holds a word of `group` that the other lacks. "Live in" says where a thing goes. */
function differIn(group: ReadonlySet<string>, a: string, b: string): boolean {
  const held = (ask: string) =>
    new Set(
      words(ask.replace(/\blive in\b/gi, ''))
        .map(meaningOf)
        .filter(w => group.has(w)),
    )
  const [x, y] = [held(a), held(b)]

  return !isWithin(x, y) && !isWithin(y, x)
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
 * Whether `candidate` rewords the request `item` holds. Both name the same action and target in any order. Either may
 * add a condition, and `candidate` may leave out a phrase after a preposition: "Merge PR #42 into next?" and "OK to
 * merge #42 now that CI is green?". A phrase it adds makes a new request, as "on production" does after "Run the
 * migration?", unless both name the same number. So does any other word only one has. When both offer the same choice,
 * the options they list don't count, and `candidate` may name less than `item` does.
 */
export function rewordsRequest(item: Choice, candidate: Choice): boolean {
  if (contrasts(keyWords(item.ask), keyWords(candidate.ask))) return false
  if ([QUALIFIERS, ACTIONS_LEFT_OUT].some(group => differIn(group, item.ask, candidate.ask))) return false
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
  const namesSameNumber = [...a.subject.keys()].some(word => /\d/.test(word) && b.subject.has(word))
  const leavesOutDetail = onlyB.length === 0 && (isSameChoice || isDetail(onlyA))
  const addsDetail = onlyA.length === 0 && isDetail(onlyB) && namesSameNumber

  return leavesOutDetail || addsDetail
}
