import { GENERIC, keyWords, meaningOf, words } from './ask-words'

/** A running session another one's ask may name: by its tab, or by the title of its Status. */
export type NameableSession<K extends string = string> = {
  key: K
  names: readonly (string | null | undefined)[]
  asks: readonly { id: string; kind: string; title: string }[]
}

/** The session an ask sends the person to, and those of its open questions and tasks the ask can mean. */
export type NamedSession<K extends string = string> = { key: K; askIds: readonly string[] }

/** Stands for the session's name in the wordings below. */
const NAME = '\0'
const ROOM = '(?:tab|session|terminal|agent|pane|inbox)'
/** The name with "tab" or a possessive after it, so that a plain word such as "review" is not read as a session's. */
const MARKED = `(?:the )?${NAME}(?:(?:['’]s?)? ${ROOM}(?:['’]s)?|['’]s?)`
const PLACE = `(?:${MARKED}|(?:the )?${NAME})`
const HOW_MANY = '(?:one|two|three|four|five|six|seven|eight|nine|ten|several|some|\\d+)'
const COUNTED = `(?:(?:the|its|an?|all|both)(?: the)? )?(?:${HOW_MANY} )?(?:(?:open|waiting|new) )?(?:questions?|tasks?|asks?|requests?|decisions?)`
const ASKS = `${COUNTED}(?: and ${COUNTED})?`
const ON_YOU = '(?: (?:on|for) you)'
const NEEDS_YOU = '(?:still )?needs? (?:you|an answer|your (?:answer|reply|decision|attention))'
const WAIT = `(?:(?:still )?waits?${ON_YOU}?|(?:(?:is|are) )?(?:still )?waiting${ON_YOU}?|(?:is|are) (?:still )?open|${NEEDS_YOU})`
const TOPIC = '(?:(?:\\s*[:,–—]| -)\\s*(.+)| (?:about|on|regarding) (.+)|[.!?])?'

const WORDINGS = [
  // "Answer the billing tab's question about retries", "Answer billing tab: retry how often?"
  `answer (?:${ASKS} (?:from|in|at|of) )?${PLACE}(?: ${ASKS})?${TOPIC}`,
  `(?:answer|reply to|respond to) (?:${ASKS} (?:from|in|on|at|of) )?${MARKED}(?: ${ASKS})?${TOPIC}`,
  // "Go to the billing tab and answer: retry how often?"
  `(?:go to|open|switch to) ${MARKED} (?:and|to) (?:answer|reply)(?: it| ${ASKS})?${TOPIC}`,
  // "billing: 5 tasks wait in its tab"
  `${PLACE}(?:\\s*[:,–—]| -| has| have)? ${ASKS} ${WAIT}(?: (?:in|on) (?:its|the|that) ${ROOM})?${TOPIC}`,
  // "billing is waiting on you: retry how often?"
  `${PLACE} (?:(?:still )?waits?${ON_YOU}|is (?:still )?waiting${ON_YOU}|${NEEDS_YOU})${TOPIC}`,
  // "5 tasks wait in the billing tab"
  `${ASKS} ${WAIT} (?:(?:in|at) ${PLACE}|on ${MARKED})${TOPIC}`,
  // "Retry how often? Answer in billing's tab."
  `(.+?)[.?!:;,–—]\\s*(?:answer|reply|respond|decide)(?: it| this| that| them)? (?:in|on|at) ${MARKED}[.!]?`,
].map(wording => new RegExp(`^(?:please )?${wording}$`, 'iu'))

const ONLY_ASKS = new RegExp(`^${ASKS}(?: ${WAIT})?[.!]?$`, 'iu')
const NAMES_SEVERAL = /[,;&+]|\b(?:and|plus|also|then)\b/i
const PLURAL_ASKS = /\b(?:questions|tasks|asks|requests|decisions)\b/i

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

/** The topic `ask` gives for the session called `name`, '' when it gives none, or null when it does not send the person there. */
function topicFor(ask: string, name: string): string | null {
  const spot = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, 'giu')
  for (const { index } of ask.matchAll(spot)) {
    const text = `${ask.slice(0, index)}${NAME}${ask.slice(index + name.length)}`
    for (const wording of WORDINGS) {
      const match = wording.exec(text)
      if (match) return match.slice(1).find(group => group !== undefined) ?? ''
    }
  }

  return null
}

/** Whether an ask can be what `topic` is about: it shares most of the topic's telling words, and no number differs. */
function fitsTopic(topic: string, { kind, title }: { kind: string; title: string }): boolean {
  const isOtherKind = topic.endsWith('?') && kind === 'task' && !title.endsWith('?')
  if (isOtherKind) return false
  const spoken = (text: string) => ` ${words(text).join(' ')} `
  if (words(topic).length > 1 && spoken(title).includes(spoken(topic))) return true
  const theirs = new Set(words(title).map(meaningOf))
  const telling = [...keyWords(topic)].filter(word => !GENERIC.has(word))
  const shared = telling.filter(word => theirs.has(meaningOf(word))).length
  const hasOtherNumber = telling.some(word => /\p{N}/u.test(word) && !theirs.has(meaningOf(word)))

  return shared > telling.length / 2 && !hasOtherNumber
}

/** Whether `ask` sends the person to all that waits there: it gives no topic, or it names several things. */
function meansAll(ask: string, topic: string): boolean {
  return ONLY_ASKS.test(topic) || topic === '' || NAMES_SEVERAL.test(topic) || PLURAL_ASKS.test(ask.replace(topic, ''))
}

/**
 * The one session in `sessions` that `ask` sends the person to, in one of the `WORDINGS`. Null when none or several fit,
 * since the wrong session is worse than none. A name that another fitting one holds whole, as "Shop" in "Shop - docs",
 * does not count. An ask about one thing means the asks that share its topic, and any other means every open question
 * and task there.
 */
export function namedSession<K extends string>(
  ask: string,
  sessions: readonly NameableSession<K>[],
): NamedSession<K> | null {
  const text = withoutLead(ask)
  const fitting = sessions.flatMap(session => {
    const names = session.names.flatMap(name => (name && oneLine(name) ? [oneLine(name)] : []))
    const read = names.map(name => ({ name: name.toLowerCase(), topic: topicFor(text, name) }))
    return read.flatMap(({ name, topic }) => (topic === null ? [] : [{ session, name, topic }]))
  })
  const whole = fitting.filter(f => !fitting.some(o => o.name !== f.name && o.name.includes(f.name)))
  const [only] = whole
  if (only === undefined || whole.some(({ session }) => session !== only.session)) return null
  const { session, topic } = only
  const open = session.asks.filter(({ kind }) => kind === 'question' || kind === 'task')
  const meant = meansAll(text, topic) ? open : open.filter(a => fitsTopic(topic, a))

  return { key: session.key, askIds: meant.map(({ id }) => id) }
}
