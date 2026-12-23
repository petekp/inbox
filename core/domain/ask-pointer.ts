import type { AskBelow } from './ask-match'
import { GENERIC, keyWords, meaningOf, words } from './ask-words'

/** "Answer the billing tab's question on how to retry", and the same with "reply to" or with only the tab's own name. */
const POINTER =
  /^(?:answer|reply to|respond to) (?:the (.+) (?:tab|session|terminal|agent)|(.+))['’]s questions?(?: (?:about|on|regarding) (.+?))?\.?$/iu
const TOPIC_OPENING = /^(?:how to|how|which|what|whether|when|where|why|who)\b/i
/** Words and marks that can start a second request, or limit the first. */
const CARRIES_MORE =
  /\b(?:and|then|also|plus|before|after|once|unless|until|so|with|without|if|when|while|but|only|not|never|by|today|tomorrow)\b|[^\p{L}\p{N}\s'’#-]|\s-/iu

/** A word's stem, with "retries" read as "retry", which `meaningOf` keeps apart. */
const stemOf = (word: string) => meaningOf(word.replace(/ies$/, 'y'))

function fits(topic: string, ask: string): boolean {
  const theirs = new Set(words(ask).map(stemOf))
  const hasOtherNumber = words(topic).some(w => /\p{N}/u.test(w) && !theirs.has(stemOf(w)))
  const isShared = [...keyWords(topic)].some(w => !GENERIC.has(w) && theirs.has(stemOf(w)))

  return isShared && !hasOtherNumber && !CARRIES_MORE.test(topic.replace(TOPIC_OPENING, ''))
}

/**
 * The question in `below` that task `ask` only sends the person to, in the one form `POINTER` gives. It names one
 * session below by its whole tab name, and a topic it gives fits that session's question. Any other wording points at
 * none, since a request hidden by mistake costs more than one shown twice. So does a session that may have ended.
 */
export function pointedAtBelow(below: readonly AskBelow[], ask: string): AskBelow | undefined {
  const [, place, owner, topic] = POINTER.exec(ask.trim().replace(/\s+/g, ' ')) ?? []
  const named = below.filter(b => (place ? b.tab.toLowerCase() === place.toLowerCase() : b.tab === owner))
  if (new Set(named.map(b => b.terminal)).size !== 1) return undefined

  return named.find(b => b.kind === 'question' && !b.mayHaveEnded && (topic === undefined || fits(topic, b.ask)))
}
