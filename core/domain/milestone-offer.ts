// The one row that offers to start the next milestone of the agent's plan, once a reply finished the work before it and
// left the start to the person. The inbox model names the milestone and `core/view/milestone-offer-settled.ts` decides
// when the row shows.

import type { Exchange, Item, Ledger, Milestone, SessionStatus } from '../../types'
import { closedAt, inIdOrder } from './ledger-close'
import { plainText } from './plain-text'
import type { Update } from './reply-parse'
import { hasAgentPlan } from './status-agent-plan'

const NL = '\n'
export const START = 'Start'
const MAX_OTHER_STEPS = 2
/** What stands in the line for no other step, or for the start that is always there. */
const NO_OTHER_STEP = /^(?:[-–—]|none|n\/a|start)$/i

/** The offer an answer of the inbox model holds: the id of the milestone, and the other steps the reply offered. */
export type OfferLine = { id: string; steps: string[] }

export const startAsk = (m: Pick<Milestone, 'name'>): string => `Start “${m.name}”?`

const agentPlan = (o: SessionStatus | null): Milestone[] =>
  o !== null && hasAgentPlan(o) ? o.milestones.filter(m => m.status !== 'dropped') : []

/** The agent's plan and the line that offers its next milestone, for the ledger call. Empty when nothing in it can start. */
export function planBlocks(ledger: Ledger): string[] {
  const plan = agentPlan(ledger.overview)
  if (!plan.some(m => m.status === 'queued')) return []

  return [
    `<plan>${NL}${plan.map(m => `${m.id} | ${m.name}`).join(NL)}${NL}</plan>`,
    `The agent works through this plan. One more key applies here, and it can stand alone in place of NONE:
OFFER: <id> | <other steps>
  At most one line, when <reply> says the work before a phase in <plan> is finished and leaves starting that phase to the person, as in "Ready for the next phase when you are". id: that phase, in place of a NEW line for it. other steps: up to 2 other steps <reply> offers to take now, at most 5 words each and separated by " / ", or "-". Never name a step that needs a yes of its own, such as a commit, push, merge or release: write its NEW line instead. Write no OFFER line when the agent goes on by itself, waits for something that still runs or for another agent, or asks something that phase needs first.`,
  ]
}

/** Reads the value of an OFFER line. Null when it names no milestone. */
export function readOffer(value: string): OfferLine | null {
  const [target = '', given = ''] = value.split('|')
  const id = /\bm\d+\b/.exec(target)?.[0]
  if (id === undefined) return null
  const steps = given
    .split(/\s+\/\s+/)
    .map(step => plainText(step).trim())
    .filter(step => step !== '' && !NO_OTHER_STEP.test(step))

  return { id, steps: [...new Set(steps)].slice(0, MAX_OTHER_STEPS) }
}

/** `ledger` as a model or an agent reads it: without the offer's row, open or closed, which the inbox alone made and keeps. */
export function withoutOfferRows(ledger: Ledger): Ledger {
  const items = ledger.items.filter(i => i.startsMilestone === undefined)
  const closed = ledger.closed.filter(c => c.item?.startsMilestone === undefined)
  const hasNone = items.length === ledger.items.length && closed.length === ledger.closed.length

  return hasNone ? ledger : { ...ledger, items, closed }
}

/** `ledger` with the offer's rows of `before` put back, once a tool or a model changed it without them. */
export function withOfferRows(ledger: Ledger, before: Ledger): Ledger {
  const isMissing = (rows: { id: string }[], id: string) => !rows.some(row => row.id === id)
  const open = before.items.filter(i => i.startsMilestone !== undefined && isMissing(ledger.items, i.id))
  const closed = before.closed.filter(c => c.item?.startsMilestone !== undefined && isMissing(ledger.closed, c.id))
  if (open.length === 0 && closed.length === 0) return ledger

  return {
    ...ledger,
    items: open.reduce(inIdOrder, ledger.items),
    closed: closed.reduce((records, c) => {
      const later = records.findIndex(x => closedAt(x) > closedAt(c))
      return later < 0 ? [...records, c] : records.toSpliced(later, 0, c)
    }, ledger.closed),
  }
}

/** The answer the person gave the offer's row with a press, while its close record is kept. */
const answerTo = (ledger: Ledger, id: string): string | undefined =>
  ledger.closed.findLast(c => c.id === id && c.how === 'answered')?.outcome

/** The lines `toolActivity` and `dialogActivity` give a call of the inbox and a question to the person. */
const NO_WORK = /^(?:called inbox__|asked the user in a dialog)/

/** Whether the person's typed words started the turn of `x` and the agent did work in it, which may be the milestone's. */
export const isWorkOnTypedWords = ({ person, press, activity }: ReadTurn): boolean =>
  person !== null && press === null && activity.some(line => !NO_WORK.test(line))

/** What the offer needs of a turn the inbox model read. */
type ReadTurn = Pick<Exchange, 'person' | 'press' | 'activity'>

/**
 * The offer once the inbox model read a later reply that made none. It is over when that turn worked on what the person
 * typed. The other steps were the earlier reply's, so they go, unless the turn answered a press on the row.
 */
export function withOfferOlder(ledger: Ledger, x: ReadTurn): Ledger {
  const offer = ledger.milestoneOffer
  if (!offer) return ledger
  const { item } = offer
  if (isWorkOnTypedWords(x)) return { ...ledger, milestoneOffer: { ...offer, isFromLastReply: false, isOver: true } }
  const taken = answerTo(ledger, item.id)
  const options =
    x.press?.id === item.id ? item.options.filter(option => option === START || option !== taken) : [START]

  return { ...ledger, milestoneOffer: { ...offer, item: { ...item, options }, isFromLastReply: false } }
}

/** The offer once a catch-up read `read`. A turn whose work is not known counts as one that did some. */
export function withOfferCaughtUp(
  ledger: Ledger,
  read: readonly (Pick<Exchange, 'person'> & Partial<ReadTurn>)[],
): Ledger {
  const turns = read.map(({ person, press = null, activity = ['unknown'] }): ReadTurn => ({ person, press, activity }))

  return withOfferOlder(ledger, turns.find(isWorkOnTypedWords) ?? { person: null, press: null, activity: [] })
}

/** The row an offer of milestone `id` takes over: the one that offers it now, unless the person answered it with Start. */
function rowKept(ledger: Ledger, id: string): Item | null {
  const item = ledger.milestoneOffer?.item

  return item?.startsMilestone === id && answerTo(ledger, item.id) !== START ? item : null
}

/**
 * `ledger` with the offer in `u`. It changes no other row. An OFFER line that names no milestone still to start makes
 * none. A milestone whose offer the person dismissed is not offered again.
 */
export function withOfferRead(
  ledger: Ledger,
  { offer }: Pick<Update, 'offer'>,
  x: ReadTurn & Pick<Exchange, 'turn'>,
  now: number,
): Ledger {
  const m = offer && agentPlan(ledger.overview).find(x => x.id === offer.id && x.status === 'queued')
  const isDismissed = ledger.closed.some(c => c.how === 'dismissed' && c.item?.startsMilestone === m?.id)
  if (!offer || !m || isDismissed) return withOfferOlder(ledger, x)
  const kept = rowKept(ledger, m.id)
  const taken = kept ? answerTo(ledger, kept.id) : undefined
  const options = [START, ...offer.steps.filter(step => step !== taken)]
  const row = kept ?? { id: `i${ledger.nextId}`, turn: x.turn, at: now }
  const item: Item = {
    id: row.id,
    kind: 'question',
    label: null,
    ask: startAsk(m),
    options,
    rec: START,
    helps: [],
    turn: row.turn,
    at: row.at,
    from: 'update',
    startsMilestone: m.id,
  }
  const nextId = kept ? ledger.nextId : ledger.nextId + 1

  return { ...ledger, milestoneOffer: { item, isFromLastReply: true }, nextId }
}
