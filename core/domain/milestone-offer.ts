// The one row that offers to start the next milestone of the agent's plan, once a reply finished the work before it and
// left the start to the person. The inbox model names the milestone and `core/runtime/milestone-offer-settled.ts` decides
// when the row shows.

import type { Exchange, Item, Ledger, Milestone, MilestoneOffer, SessionStatus } from '../../types'
import { meaningOf, words } from './ask-words'
import { plainText } from './plain-text'
import type { Update } from './reply-parse'
import { hasAgentPlan } from './status-agent-plan'

const NL = '\n'
export const START = 'Start'
const MAX_OTHER_STEPS = 2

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
  At most one line, when <reply> says the work before a phase in <plan> is finished and leaves starting that phase to the person, as in "Ready for the next phase when you are". id: that phase. other steps: up to 2 other steps the reply offers to take now instead, at most 5 words each, separated by " / ", as in "Push first", or "-". Write no NEW line for the phase or for those steps. Write no OFFER line when the agent goes on by itself, waits for something that still runs or for another agent, or asks the person something else first.`,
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
    .filter(step => step !== '' && step !== '-' && step.toLowerCase() !== START.toLowerCase())

  return { id, steps: [...new Set(steps)].slice(0, MAX_OTHER_STEPS) }
}

/** `ledger` as a model or an agent reads it: without the offer's row, which the inbox alone made and keeps. */
export function withoutOfferRows(ledger: Ledger): Ledger {
  const items = ledger.items.filter(i => i.startsMilestone === undefined)
  const closed = ledger.closed.filter(c => c.item?.startsMilestone === undefined)
  const isSame = items.length === ledger.items.length && closed.length === ledger.closed.length

  return isSame ? ledger : { ...ledger, items, closed }
}

const ORDER_WORDS = ['first', 'now', 'then', 'next', 'the', 'a', 'it']
const START_WORDS = new Set(
  [
    ...ORDER_WORDS,
    ...'start begin go ahead on onto to with continue proceed move ready work should i we shall'.split(' '),
  ].map(meaningOf),
)
const LEAVES_IT = /^(?:not (?:yet|now)|no|hold|later|wait|skip|cancel)\b/i

/** Whether a question only asks for the go: it has at most one answer, or one of its answers leaves the work undone. */
const asksForTheGo = (a: Pick<Item, 'kind' | 'options'>): boolean =>
  a.kind === 'question' && (a.options.length < 2 || a.options.some(option => LEAVES_IT.test(option)))

const stemsOf = (text: string): string[] => words(text).map(meaningOf)

/** Whether `ask` asks for the go on `step`, as "Push the branch now?" does for "Push first". */
function namesStep(ask: string, step: string): boolean {
  const asked = new Set(stemsOf(ask))
  const named = stemsOf(step).filter(w => !START_WORDS.has(w))

  return named.length > 0 && named.every(w => asked.has(w))
}

/** Whether `ask` names nothing but the start of milestone `m`, as "Start phase 2?" does for "Phase 2: import". */
function namesStart(ask: string, m: Milestone): boolean {
  const name = new Set(stemsOf(m.name))

  return stemsOf(ask).every(w => START_WORDS.has(w) || name.has(w))
}

/** `u` without the NEW lines that `isRepeat` picks, with each ASKED line pointing at the line it named. */
function withoutRepeats(u: Update, isRepeat: (a: Update['added'][number]) => boolean): Update {
  const places = u.added.flatMap((a, place) => (isRepeat(a) ? [] : [place]))
  if (places.length === u.added.length) return u
  const asked = u.asked.flatMap(a => {
    if (typeof a.item === 'string') return [a]
    const item = places.indexOf(a.item)

    return item < 0 ? [] : [{ ...a, item }]
  })

  return { ...u, asked, added: places.flatMap(place => u.added[place] ?? []) }
}

/** The answer the person gave the offer's row with a press, while its close record is kept. */
const answerTo = (ledger: Ledger, id: string): string | undefined =>
  ledger.closed.findLast(c => c.id === id && c.how === 'answered')?.outcome

/**
 * The offer once the inbox model read a later reply that made none. The other steps were that earlier reply's, so they
 * go, unless the turn answered a press on the row, which says which one of them was taken.
 */
export function withOfferOlder(ledger: Ledger, press: Exchange['press'] = null): Ledger {
  const offer = ledger.milestoneOffer
  if (!offer) return ledger
  const { item } = offer
  const taken = answerTo(ledger, item.id)
  const options = press?.id === item.id ? item.options.filter(option => option === START || option !== taken) : [START]

  return { ...ledger, milestoneOffer: { item: { ...item, options }, isFromLastReply: false } }
}

/** The row an offer of milestone `id` takes over: the one that offers it now, unless the person answered it with Start. */
function rowKept(ledger: Ledger, id: string): Item | null {
  const item = ledger.milestoneOffer?.item

  return item?.startsMilestone === id && answerTo(ledger, item.id) !== START ? item : null
}

/**
 * `ledger` with the offer in `u`, and `u` without the NEW lines that ask for the same go. An OFFER line that names no
 * milestone still to start changes nothing. A milestone whose offer the person dismissed is not offered again.
 */
export function withOfferRead(
  ledger: Ledger,
  u: Update,
  { turn, press }: Pick<Exchange, 'turn' | 'press'>,
  now: number,
): { ledger: Ledger; update: Update } {
  const older = withOfferOlder(ledger, press)
  const { offer } = u
  const m = offer && agentPlan(ledger.overview).find(x => x.id === offer.id && x.status === 'queued')
  if (!offer || !m) return { ledger: older, update: u }
  const isStart = (a: Update['added'][number]) => asksForTheGo(a) && namesStart(a.ask, m)
  const isDismissed = ledger.closed.some(c => c.how === 'dismissed' && c.item?.startsMilestone === m.id)
  if (isDismissed) return { ledger: older, update: withoutRepeats(u, isStart) }
  const isStep = (a: Update['added'][number]) => asksForTheGo(a) && offer.steps.some(step => namesStep(a.ask, step))
  const kept = rowKept(ledger, m.id)
  const taken = kept ? answerTo(ledger, kept.id) : undefined
  const options = [START, ...offer.steps.filter(step => step !== taken)]
  const row = kept ?? { id: `i${ledger.nextId}`, turn, at: now }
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
  const milestoneOffer: MilestoneOffer = { item, isFromLastReply: true }
  const nextId = kept ? ledger.nextId : ledger.nextId + 1

  return {
    ledger: { ...ledger, milestoneOffer, nextId },
    update: withoutRepeats(u, a => isStart(a) || isStep(a)),
  }
}
