import type { AskBelow } from './ask-match'
import { contrasts, GENERIC, keyWords, meaningOf, words } from './ask-words'

const stemsOf = (list: string) => new Set(list.split(/\s+/).map(meaningOf))

/** Acts that settle another session's ask, and the names of such an ask. */
const ANSWERING = stemsOf(
  'answer reply respond decide choose pick approve confirm unblock complete question ask decision task',
)
/** Acts that only take the person to a session. */
const GOING = stemsOf('go open switch see look check visit handle')
/** Words that add nothing to a pointer: where the ask waits, that it waits, and function words. */
const ADDS_NOTHING = stemsOf(
  `tab session terminal agent pane window inbox herdr wait pending there here a an the it its this that these those s i
me my we us our you your they their them he she is are be has have do does can to in into on onto at of for from by
with about over regarding and or so if please`,
)
/** What comes before a session's ask is described, as in "the question about retries". */
const TOPIC =
  /\b(?:question|ask|decision|task)s?\b.*?\b(?:about|on|over|regarding|of|for|to|whether|which|what|how|when|where|why|who)\b(.*)$/i
/** Words that can start a second request, or limit the first. */
const CARRIES_MORE = /\b(?:and|then|also|plus|before|after|once|unless|until|so|with|without)\b|[,;:]|\.\s/i
/** How many asks wait, as in "the 2 open questions". */
const COUNT =
  /\b(?:\d+|one|two|three|four|five|both)\s+(?=(?:(?:open|pending|waiting)\s+)?(?:question|ask|decision|task)s?\b)/gi

const BETWEEN_WORDS = '[^\\p{L}\\p{N}]+'
const PLACE = '(?:tab|session|terminal|agent|inbox|pane|window)'

/** A word's stem, with "retries" read as "retry", which `meaningOf` keeps apart. */
const stemOf = (word: string) => meaningOf(word.replace(/ies$/, 'y'))

function stemsIn(ask: string): Set<string> {
  return new Set(words(ask).map(stemOf))
}

function tellingWords(text: string): string[] {
  return words(text)
    .filter(w => !GENERIC.has(w))
    .map(stemOf)
    .filter(w => !ANSWERING.has(w) && !GOING.has(w) && !ADDS_NOTHING.has(w))
}

/**
 * Where an ask names `below`'s session: by its terminal, by its whole tab name as written or as an owner, as in
 * "Billing's question", or by some of the tab's words before a place, as in "the billing tab". A tab's words elsewhere
 * can be the subject: "Decide whether to retry" names no tab called "Retry".
 */
function namesOf(below: AskBelow): RegExp[] {
  const tab = words(below.tab)
  const parts = tab
    .flatMap((_, start) => tab.slice(start).map((_, length) => tab.slice(start, start + length + 1)))
    .filter(part => tellingWords(part.join(' ')).length > 0)
    .toSorted((a, b) => b.length - a.length)
    .map(part => part.join(BETWEEN_WORDS))
  const beforePlace = `(?=(?:['’]s?)?\\s+${PLACE}s?(?![\\p{L}\\p{N}])|[^.;]*\\s${PLACE}s(?![\\p{L}\\p{N}]))`
  const whole = (name: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${name})(?![\\p{L}\\p{N}])`, flags)
  const asWritten = below.tab.match(/[\p{L}\p{N}]+/gu)?.join(BETWEEN_WORDS)

  return [
    whole(words(below.terminal).join(BETWEEN_WORDS), 'giu'),
    ...(asWritten && /\p{Lu}/u.test(below.tab) ? [whole(asWritten, 'gu')] : []),
    ...(parts.length > 0
      ? [whole(`${tab.join(BETWEEN_WORDS)}(?=['’])`, 'giu'), whole(`(?:${parts.join('|')})${beforePlace}`, 'giu')]
      : []),
  ]
}

/** `text` without the names of `below`'s session. */
function withoutNames(text: string, below: AskBelow): string {
  return namesOf(below).reduce((rest, name) => rest.replace(name, ' '), text)
}

/** Whether `topic`, which says what `below`'s ask is about, fits that ask and asks for nothing else. */
function describes(topic: string, below: AskBelow): boolean {
  const theirs = stemsIn(below.ask)
  const telling = tellingWords(topic)
  if (telling.every(w => theirs.has(w))) return true
  const hasOtherNumber = telling.some(w => /\p{N}/u.test(w) && !theirs.has(w))

  return (
    telling.some(w => theirs.has(w)) &&
    !hasOtherNumber &&
    !CARRIES_MORE.test(topic) &&
    !contrasts(keyWords(below.ask), keyWords(topic))
  )
}

/**
 * The ask in `below` that `ask` only sends the person to: it names that ask's session, and all it says besides is to go
 * there or to answer, and what the ask is about. "Answer the billing tab's question on how to retry" points at the
 * billing tab's "Retry a failed payment after an hour or a day?". "Answer the billing tab's question, then restart its
 * worker" holds more, so it points at none. When in doubt it is none, since a request hidden by mistake costs more than
 * one shown twice.
 */
export function pointedAtBelow(below: readonly AskBelow[], ask: string): AskBelow | undefined {
  const text = ask.replace(COUNT, ' ')
  const unnamed = below.reduce(withoutNames, text)
  const topic = TOPIC.exec(unnamed)?.[1] ?? ''
  const pointer = unnamed.slice(0, unnamed.length - topic.length)
  const said = words(pointer).map(meaningOf)
  const isAnswering = said.some(w => ANSWERING.has(w))
  const isGoing = said.some(w => GOING.has(w)) && tellingWords(unnamed).length === 0
  if (!isAnswering && !isGoing) return undefined
  const saysQuestion = /\bquestions?\b/i.test(pointer)

  return below.find(b => {
    const isNamed = withoutNames(text, b) !== text
    const theirs = stemsIn(b.ask)
    const isPointerWhole = tellingWords(pointer).every(w => theirs.has(w))

    return isNamed && isPointerWhole && (!saysQuestion || b.kind === 'question') && describes(topic, b)
  })
}
