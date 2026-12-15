import type { Closed, Exchange, Item, Ledger } from '../../types'
import { keyWords, matchOpen, recommendedOption, words } from './ask-match'
import { namesThing } from './ask-subject'
import { isWorkOutcome } from './ledger-close'
import type { Update } from './reply-parse'
import { stem } from './status-limits'

/**
 * Words an answer can hold without naming what it answers: yes and no, go-aheads, put-offs, picks by place or by the
 * recommendation, the words that say a step was done, and the words of an answer told in the third person, as "the
 * user approved".
 */
const BARE_ANSWER_WORDS = new Set(
  `yes yeah yep sure okay fine good great sounds agree agreed approve approved lgtm let lets ahead proceed continue
not yet now later nope never mind skip both neither either none recommended recommendation option first second third
last one two three done did finished completed ran please thanks thank keep leave that this them those go
user person they said says answered chose picked wants asked confirmed`
    .split(/\s+/)
    .map(stem),
)

const stemsOf = (text: string) => new Set([...keyWords(text)].map(stem))

/** The stems of `text` that name a thing: its key words other than BARE_ANSWER_WORDS. */
const namedStems = (text: string) => [...stemsOf(text)].filter(w => !BARE_ANSWER_WORDS.has(w))

const itemStems = (item: Pick<Item, 'ask' | 'options' | 'label'>) =>
  stemsOf([item.ask, ...item.options, item.label ?? ''].join(' '))

/**
 * Whether `answer`, given as the person's answer to `item`, was meant for another open item: it shares a word with
 * that item's ask, options or label, and none with `item`'s. "Change captions first" on "Hide the daytime row now?",
 * while "Change the captions or the timing first?" is open, is the model mixing up two items. An answer that names
 * nothing, or names something no open item names, as "Use SQLite instead", is left to the model.
 */
export function isAnswerForOther(
  item: Pick<Item, 'id' | 'ask' | 'options' | 'label'>,
  answer: string,
  open: readonly Pick<Item, 'id' | 'ask' | 'options' | 'label'>[],
): boolean {
  const named = namedStems(answer)
  const fits = (other: Pick<Item, 'ask' | 'options' | 'label'>) => {
    const known = itemStems(other)
    return named.some(w => known.has(w))
  }

  return !fits(item) && open.some(o => o.id !== item.id && fits(o))
}

const sameText = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

/** An outcome without the "closed by <agent>: " an agent's close starts with. */
const AGENT_CLOSE = /^closed by \w+: /i

/**
 * Whether a close of work done or overtaken that names a particular thing, as "done: posted the issue as #615",
 * repeats word for word the outcome of an item that closed before, by the inbox, by the agent or earlier in the same
 * update: the model copying one close onto another item. A generic outcome, as "done: pushed", can close two items.
 */
export function repeatsEarlierOutcome(
  closed: readonly Pick<Closed, 'id' | 'outcome'>[],
  close: Update['closed'][number],
): boolean {
  const work = (outcome: string) => outcome.replace(AGENT_CLOSE, '')
  const outcome = work(close.outcome)
  const isSpecific = isWorkOutcome(outcome) && namesThing(outcome)

  return isSpecific && closed.some(c => c.id !== close.id && sameText(work(c.outcome), outcome))
}

const AGENT_MESSAGE = /<hc from=[^>]*>[\s\S]*?<\/hc>/g

/** Whether everything in `person` came from other agents, each message in its `<hc from=…>…</hc>` tag. */
function isAgentMessage(person: string | null): boolean {
  const text = person ?? ''

  return text.includes('<hc from=') && text.replace(AGENT_MESSAGE, '').trim() === ''
}

/** Whether a CLOSED outcome is the person's answer, not one of systemText's "done:" or "no longer applies:" forms. */
export function isPersonsAnswer(outcome: string): boolean {
  return outcome.trim() !== '' && !isWorkOutcome(outcome)
}

/**
 * `update` without what the exchanges it read cannot support: answers when every person's message came from another
 * agent, and for questions the agent recorded, options, recommendations and asks nobody said. A catch-up reads several
 * exchanges, so `exchanges` holds each one's person's message and reply. With none to read, as a catch-up from the
 * transcript, the update is kept as it is.
 */
export function exchangeChecked(
  ledger: Ledger,
  update: Update,
  exchanges: readonly Pick<Exchange, 'person' | 'reply'>[],
): Update {
  if (exchanges.length === 0) return update
  const isFromAgent = exchanges.every(ex => isAgentMessage(ex.person))
  const isFinding = (id: string) => ledger.findings.some(f => f.id === id)
  const closed = isFromAgent ? update.closed.filter(c => isFinding(c.id) || !isPersonsAnswer(c.outcome)) : update.closed

  const isSaid = saidIn(exchanges)

  return {
    ...update,
    closed,
    updated: groundedUpdates(ledger, update.updated, isSaid),
    added: groundedRestatements(ledger, update.added, new Set(closed.map(c => c.id)), isSaid),
  }
}

/**
 * Whether a word of `text` is in a person's message or reply of `exchanges`. Text made only of BARE_ANSWER_WORDS, as
 * "Yes", needs one of those words: "The build passed." does not say Yes.
 */
function saidIn(exchanges: readonly Pick<Exchange, 'person' | 'reply'>[]): (text: string) => boolean {
  const all = exchanges.map(ex => `${ex.person ?? ''} ${ex.reply}`).join(' ')
  const said = stemsOf(all)
  const saidWords = new Set(words(all).map(stem))

  return text => {
    const named = namedStems(text)
    return named.length > 0 ? named.some(w => said.has(w)) : words(text).some(w => saidWords.has(stem(w)))
  }
}

/**
 * `updated` without the options and recommendations nothing in the exchange said, for questions the agent recorded.
 * The agent chose those options, so a new option, recommendation or ask stays only when a word of it is in the
 * person's message or the reply. "Read the code first" does not replace "Build our own instead" unless one of them
 * said so.
 */
function groundedUpdates(
  ledger: Ledger,
  updated: Update['updated'],
  isSaid: (text: string) => boolean,
): Update['updated'] {
  return updated.map(change => {
    const item = ledger.items.find(i => i.id === change.id)
    if (item?.from !== 'record') return change
    const isNew = (option: string) => !item.options.some(o => sameText(o, option))
    const options = change.options && change.options.filter(isNew).every(isSaid) ? change.options : null
    const named = recommendedOption(options ?? item.options, change.rec)
    const rec = change.rec && (named === item.rec || isSaid(change.rec)) ? change.rec : null
    const ask = change.ask && isSaid(change.ask) ? change.ask : null

    return { ...change, options, rec, ask }
  })
}

/**
 * `added` without a new recommendation nothing in the exchange said, on a NEW line that may restate a recorded
 * question. The line may restate one item among all open items, and another once the update's CLOSED lines apply.
 */
function groundedRestatements(
  ledger: Ledger,
  added: Update['added'],
  closedIds: ReadonlySet<string>,
  isSaid: (text: string) => boolean,
): Update['added'] {
  const stillOpen = ledger.items.filter(i => !closedIds.has(i.id))

  return added.map(a => {
    if (a.rec === null || isSaid(a.rec)) return a
    const restated = [ledger.items[matchOpen(ledger.items, a)], stillOpen[matchOpen(stillOpen, a)]]
    const isChanged = (item: Item | undefined) =>
      item?.from === 'record' && recommendedOption(item.options, a.rec) !== item.rec

    return restated.some(isChanged) ? { ...a, rec: null } : a
  })
}
