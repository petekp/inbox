import { GENERIC, keyWords, meaningOf, words } from './ask-words'

type Ask = { id: string; kind: string; title: string }

/** A running session another one's ask may name: by its tab, or by the title of its Status. */
export type NameableSession<K extends string = string> = {
  key: K
  names: readonly (string | null | undefined)[]
  asks: readonly Ask[]
}

/** The session an ask sends the person to, and every open question and task there it can mean. */
type Destination<K extends string> = { key: K; askIds: readonly string[] }

/** The session an ask sends the person to, and the open question or task there it means. Null when that is not one. */
export type NamedSession<K extends string = string> = { key: K; askId: string | null }

/** Stands for the session's name in the wordings below. */
const NAME = '\0'
const ROOM = '(?:tab|session)'
/** The name with "tab", "session" or a possessive after it. A plain word such as "review" is not read as a session's. */
const MARKED = `(?:the )?${NAME}(?:(?:['’]s?)? ${ROOM}(?:['’]s)?|['’]s?)`
const IN_ITS_TAB = `(?:in|on) (?:its|the|that) ${ROOM}`
const HOW_MANY = '(?:one|two|three|four|five|six|seven|eight|nine|ten|several|some|\\d+)'
const COUNTED = `(?:(?:the|its|an?|all|both)(?: the)? )?(?:${HOW_MANY} )?(?:(?:open|waiting|new) )?(?:questions?|tasks?|asks?|requests?|decisions?)`
const ASKS = `${COUNTED}(?: and ${COUNTED})?`
const ON_YOU = '(?: (?:on|for) you)'
const NEEDS_YOU = '(?:still )?needs? (?:you|an answer|your (?:answer|reply|decision|attention))'
const WAIT = `(?:(?:still )?waits?${ON_YOU}?|(?:(?:is|are) )?(?:still )?waiting${ON_YOU}?|(?:is|are) (?:still )?open|${NEEDS_YOU})`
const HAS = '(?:\\s*[:,–—]| has| have)?'
const TOPIC = '(?:\\s*[:,–—]\\s*(.+)| (?:about|on|regarding) (.+)|[.!?])?'

const WORDINGS = [
  // "Answer the billing tab's question about retries", "Answer billing tab: retry how often?"
  `(?:answer|reply to|respond to) (?:${ASKS} (?:from|in|on|at|of) )?${MARKED}(?: ${ASKS})?${TOPIC}`,
  // "Go to the billing tab and answer: retry how often?"
  `(?:go to|open|switch to) ${MARKED} (?:and|to) (?:answer|reply)(?: it| ${ASKS})?${TOPIC}`,
  // "billing: 5 tasks wait in its tab"
  `(?:the )?${NAME}${HAS} ${ASKS} ${WAIT} ${IN_ITS_TAB}${TOPIC}`,
  // "The billing tab has 2 questions waiting"
  `${MARKED}${HAS} ${ASKS} ${WAIT}${TOPIC}`,
  // "The billing tab is waiting on you: retry how often?"
  `${MARKED} (?:(?:still )?waits?${ON_YOU}|is (?:still )?waiting${ON_YOU}|${NEEDS_YOU})${TOPIC}`,
  // "5 tasks wait in the billing tab"
  `${ASKS} ${WAIT} (?:in|at|on) ${MARKED}${TOPIC}`,
  // "Retry how often? Answer in billing's tab."
  `(.+?)[.?!:;,–—]\\s*(?:answer|reply|respond|decide)(?: it| this| that| them)? (?:in|on|at) ${MARKED}[.!]?`,
].map(wording => new RegExp(`^(?:please )?${wording}$`, 'iu'))

const ONLY_ASKS = new RegExp(`^${ASKS}(?: ${WAIT})?[.!]?$`, 'iu')
/** A topic that can be about more than one thing, as "the retry and the logo" and "Retry? Which logo?". */
const NAMES_SEVERAL = /[,;&+]|\b(?:and|plus|also|then)\b|[.?!]\s+\S/i
const SEVERAL_ASKS = /\b(?:questions|tasks|asks|requests|decisions)\b|\b(?:question|task|ask|request|decision) and\b/i

const WITH_ANY_NAME = WORDINGS.map(({ source, flags }) => new RegExp(source.replaceAll(NAME, '.{1,120}?'), flags))

const LEAD = /^(?:needs you|waiting on you|waits on you)\s*:\s*/i

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
/** `text` on one line, without the quotes or marks that can stand around a name. */
const oneLine = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[`*"“”]/g, '')
    .replace(/[\s\0]+/g, ' ')
    .trim()

const withoutLead = (ask: string) => oneLine(ask).replace(LEAD, '')

/** Whether `ask` reads as one that sends the person to some session, before anything reads which ones run. */
export const sendsElsewhere = (ask: string): boolean => WITH_ANY_NAME.some(wording => wording.test(withoutLead(ask)))

/** Where `name` stands in `text` as a whole name. */
const spotsOf = (text: string, name: string): number[] =>
  [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, 'giu'))].map(m => m.index)

/** How an ask names a session: from `start` to `end`, with the `topic` it gives, or '', and the words `around` both. */
type Naming = { start: number; end: number; topic: string; around: string }

/** How `text` sends the person to the session called `name`, or null when it does not. */
function namingOf(text: string, name: string): Naming | null {
  for (const start of spotsOf(text, name)) {
    const end = start + name.length
    const withSpot = `${text.slice(0, start)}${NAME}${text.slice(end)}`
    for (const wording of WORDINGS) {
      const match = wording.exec(withSpot)
      if (!match) continue
      const said = match.slice(1).find(group => group !== undefined) ?? ''
      const isCount = ONLY_ASKS.test(said)

      return { start, end, topic: isCount ? '' : said, around: isCount ? withSpot : withSpot.replace(said, () => '') }
    }
  }

  return null
}

const spoken = (text: string) => ` ${words(text).join(' ')} `

/** Whether an ask can be what `topic` is about: it shares most of the topic's telling words, and no number differs. */
export function fitsTopic(topic: string, { kind, title }: Ask): boolean {
  const isOtherKind = topic.endsWith('?') && kind === 'task' && !title.endsWith('?')
  if (isOtherKind) return false
  if (words(topic).length > 1 && spoken(title).includes(spoken(topic))) return true
  if (NAMES_SEVERAL.test(topic)) return false
  const theirs = new Set(words(title).map(meaningOf))
  const telling = [...keyWords(topic)].filter(word => !GENERIC.has(word))
  const shared = telling.filter(word => theirs.has(meaningOf(word))).length
  const hasOtherNumber = telling.some(word => /\p{N}/u.test(word) && !theirs.has(meaningOf(word)))

  return shared > telling.length / 2 && !hasOtherNumber
}

/** Each of `asks` that an ask so worded can mean. None when its words are about several. */
function fittingAsks({ topic, around }: Naming, asks: readonly Ask[]): string[] {
  if (SEVERAL_ASKS.test(around)) return []
  const otherKind = /\btask\b/i.test(around) ? 'question' : /\bquestion\b/i.test(around) ? 'task' : null

  return asks.flatMap(ask => {
    const isAsked = (ask.kind === 'question' || ask.kind === 'task') && ask.kind !== otherKind
    return isAsked && (topic === '' || fitsTopic(topic, ask)) ? [ask.id] : []
  })
}

/**
 * The one session in `sessions` that `ask` sends the person to, in one of the `WORDINGS`, by its whole name. Null when
 * two share that name, and when the text has the name of another one anywhere else, since the wrong session is worse
 * than none.
 */
export function destinationOf<K extends string>(
  ask: string,
  sessions: readonly NameableSession<K>[],
): Destination<K> | null {
  const text = withoutLead(ask)
  const known = sessions.map(session => ({
    session,
    names: session.names.flatMap(name => (name && oneLine(name) ? [oneLine(name)] : [])),
  }))
  const [found, ...rest] = known.flatMap(({ session, names }) => {
    const [naming] = names.flatMap(name => namingOf(text, name) ?? [])
    return naming ? [{ session, naming }] : []
  })
  if (found === undefined || rest.length > 0) return null
  const { session, naming } = found
  const isOutside = (start: number, name: string) => start < naming.start || start + name.length > naming.end
  const namesAnother = known.some(
    other => other.session !== session && other.names.some(name => spotsOf(text, name).some(s => isOutside(s, name))),
  )

  return namesAnother ? null : { key: session.key, askIds: fittingAsks(naming, session.asks) }
}

/** The session `destinationOf` finds, with the one question or task there that `ask` means. */
export function namedSession<K extends string>(
  ask: string,
  sessions: readonly NameableSession<K>[],
): NamedSession<K> | null {
  const to = destinationOf(ask, sessions)
  if (to === null) return null
  const [only = null, ...others] = to.askIds

  return { key: to.key, askId: others.length === 0 ? only : null }
}
