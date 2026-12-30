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
const PLACE = `(?:the )?${NAME}(?:['’]s)?(?: (?:tab|session|terminal|agent|pane|inbox))?(?:['’]s)?`
const COUNT = '(?:(?:the|its|an?|one|two|three|four|five|six|seven|eight|nine|ten|several|some|all|\\d+) )?'
const ASKS = `${COUNT}(?:(?:open|waiting|new) )?(?:questions?|tasks?|asks?|requests?|decisions?)`
const WAIT = '(?:waits?|(?:is |are )?waiting|(?:is |are )open)(?: (?:on|for) you)?'
const TOPIC = '(?:(?:\\s*[:,–—]| -)\\s*(.+)| (?:about|on|regarding) (.+)|[.!?])?'

const WORDINGS = [
  // "Answer the billing tab's question about retries", "Answer billing tab: retry how often?"
  `(?:answer|reply to|respond to) (?:${ASKS} (?:in|from|on|at|of) )?${PLACE}(?: ${ASKS})?${TOPIC}`,
  // "billing: 5 tasks wait in its tab"
  `${PLACE}(?:\\s*[:,–—]| -| has| have)? ${ASKS} ${WAIT}(?: (?:in|on) (?:its|the|that) (?:tab|session|terminal|inbox))?${TOPIC}`,
  // "5 tasks wait in the billing tab"
  `${ASKS} ${WAIT} (?:in|on|at) ${PLACE}${TOPIC}`,
  // "Retry how often? Answer in billing's tab."
  `(.+?)[.?!:;,–—]\\s*(?:answer|reply|respond|decide)(?: it| this| that| them)? (?:in|on|at) ${PLACE}[.!]?`,
].map(wording => new RegExp(`^(?:please )?${wording}$`, 'iu'))

const WITH_ANY_NAME = WORDINGS.map(({ source, flags }) => new RegExp(source.replaceAll(NAME, '.{1,120}?'), flags))

const LEAD = /^(?:needs you|waiting on you|waits on you)\s*:\s*/i

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
const oneLine = (text: string) =>
  text
    .normalize('NFKC')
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

/** Whether `title` can be what `topic` is about: they share most of the topic's telling words, and no number differs. */
function fitsTopic(topic: string, title: string): boolean {
  const theirs = new Set(words(title).map(meaningOf))
  const telling = [...keyWords(topic)].filter(word => !GENERIC.has(word))
  const shared = telling.filter(word => theirs.has(meaningOf(word))).length
  const hasOtherNumber = telling.some(word => /\p{N}/u.test(word) && !theirs.has(meaningOf(word)))

  return shared > 0 && shared >= telling.length / 2 && !hasOtherNumber
}

/**
 * The one session in `sessions` that `ask` sends the person to, in one of the `WORDINGS`. Null when none or several fit,
 * since the wrong session is worse than none. An ask that gives a topic means the asks about it, and any other means
 * every open question and task there.
 */
export function namedSession<K extends string>(
  ask: string,
  sessions: readonly NameableSession<K>[],
): NamedSession<K> | null {
  const text = withoutLead(ask)
  const named = sessions.flatMap(session => {
    const names = session.names.flatMap(name => (name && oneLine(name) ? [oneLine(name)] : []))
    const topic = names.map(name => topicFor(text, name)).find(found => found !== null)
    return topic === undefined || topic === null ? [] : [{ session, topic }]
  })
  const [only] = named
  if (only === undefined || named.length > 1) return null
  const { session, topic } = only
  const open = session.asks.filter(({ kind }) => kind === 'question' || kind === 'task')
  const meant = topic === '' ? open : open.filter(({ title }) => fitsTopic(topic, title))

  return { key: session.key, askIds: meant.map(({ id }) => id) }
}
