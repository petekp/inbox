// The one row that offers to start the next milestone of the agent's plan, once a reply finished the work before it and
// left the start to the person. The inbox model names the milestone and `core/view/milestone-offer-settled.ts` decides
// when the row shows.

import type { Exchange, Item, Ledger, Milestone, MilestoneOffer, SessionStatus, StepAsk } from '../../types'
import { namesSubject } from './ask-subject'
import { meaningOf, words } from './ask-words'
import { closedAt, inIdOrder } from './ledger-close'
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
  At most one line, when <reply> says the work before a phase in <plan> is finished and leaves starting that phase to the person, as in "Ready for the next phase when you are". id: that phase. other steps: up to 2 other steps the reply offers to take now instead, at most 5 words each, separated by " / ", as in "Push first", or "-". Write no NEW line for the phase. A step that needs the person's yes, such as a push, keeps its own NEW line. Write no OFFER line when the agent goes on by itself, waits for something that still runs or for another agent, or asks the person something else first.`,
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

/** `ledger` without the offer's open row, so that an ask a model writes becomes a question of its own. */
export function withoutOpenOffer(ledger: Ledger): Ledger {
  const items = ledger.items.filter(i => i.startsMilestone === undefined)

  return items.length === ledger.items.length ? ledger : { ...ledger, items }
}

/** `ledger` as a model or an agent reads it: without the offer's row, open or closed, which the inbox alone made and keeps. */
export function withoutOfferRows(ledger: Ledger): Ledger {
  const closed = ledger.closed.filter(c => c.item?.startsMilestone === undefined)
  const open = withoutOpenOffer(ledger)

  return closed.length === ledger.closed.length ? open : { ...open, closed }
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

const GO_WORDS = [
  ...'start begin go ahead on onto to with continue proceed move ready work should i we shall'.split(' '),
  ...'first now then next the a it this these'.split(' '),
].map(meaningOf)
/** The words that begin the next piece of work. An ask without one, as "Merge it now?", is about an act of its own. */
const BEGIN_WORDS = 'start begin go on onto continue proceed move ready'.split(' ').map(meaningOf)
/** What a step such as "Push first" acts on without naming it. */
const CODE_WORDS = 'branch commit commits change changes origin'.split(' ').map(meaningOf)
/** A name such as "notes-export" or "feat/import". "Force-push" is one too, so it is no "Push". */
const NAME = /\w+(?:[-/_.]\w+)+/g
const NAME_OR_WORD = /\w+(?:[-/_.]\w+)*/g
const COUNT = /\b\d+\b/g
const YES = /^(?:yes|yep|sure|ok(?:ay)?|approved?)\b/i
const LEAVES_IT = /^(?:not|no|do not|don['’]t|never|hold|leave|keep|later|wait|skip|cancel)\b/i

/** Whether a question only asks for the go: it has at most one answer that goes on with the work. */
const asksForTheGo = (a: Pick<Item, 'kind' | 'options'>): boolean =>
  a.kind === 'question' && a.options.filter(option => !LEAVES_IT.test(option)).length < 2

const stemsOf = (text: string): string[] => words(text).map(meaningOf)

const ownWords = (text: string): string[] => stemsOf(text).filter(w => !GO_WORDS.includes(w))

/**
 * Whether `ask` says nothing but the go on milestone `name`, as "Start phase 2?" does for "Phase 2: import". It names
 * the milestone whole, or by its number or title. "Push now?" is an act of its own beside "Phase 2: commit and push".
 */
function namesStart(ask: string, name: string): boolean {
  const asked = stemsOf(ask)
  const known = new Set([...GO_WORDS, ...stemsOf(name)])
  if (!asked.every(w => known.has(w))) return false
  const own = ownWords(ask)
  const namesPart = name.split(/[:–—]/).some(part => {
    const partWords = ownWords(part)

    return partWords.length > 0 && partWords.every(w => own.includes(w))
  })
  const namesNext = asked.includes(meaningOf('next'))

  return asked.some(w => BEGIN_WORDS.includes(w)) && (own.length === 0 || namesPart || namesNext)
}

/**
 * Whether `ask` says nothing but the go on `step`, as "Push the branch now?" does for "Push first". One word more, as in
 * "Which remote should I push to?" or "Push to production?", makes it a question of its own.
 */
function namesStep(ask: string, step: string): boolean {
  const asked = stemsOf(ask.replace(COUNT, ' '))
  const own = ownWords(step)
  const known = new Set([...GO_WORDS, ...CODE_WORDS, ...own])

  return own.length > 0 && own.every(w => asked.includes(w)) && asked.every(w => known.has(w))
}

/** Whether `ask` says what it is about: a thing it names, or a step the offer of `ledger` holds. */
export const namesWork = ({ milestoneOffer }: Ledger, ask: string): boolean =>
  namesSubject(ask) || (milestoneOffer?.item.options ?? []).some(step => namesStep(ask.replace(NAME, ' '), step))

/** Whether `ask` is about `step`, whatever else it says, as "Which remote should I push to?" is about "Push first". */
export function isAboutStep(ask: string, step: string): boolean {
  const asked = stemsOf(ask)
  const own = ownWords(step)

  return own.length > 0 && own.every(w => asked.includes(w))
}

/** Whether `option` says yes to `step` and nothing more, as "Yes", "Push" and "Yes, push it" do for "Push first". */
function givesTheGo(option: string, step: string): boolean {
  const rest = option.replace(YES, '')

  return namesStep(rest, step) || stemsOf(rest).every(w => GO_WORDS.includes(w))
}

/**
 * The one open question of `items` that only asks for the go on `step`, with its answer that gives it. `branch` is the
 * session's own, which the person need not be told. An ask that names anything else is no match.
 */
export function askOfStep(items: readonly Item[], step: string, branch: string | null): StepAsk | null {
  const withoutBranch = (text: string) =>
    branch ? text.replaceAll(NAME_OR_WORD, name => (name === branch ? ' ' : name)) : text
  const asks = items.flatMap((i): StepAsk[] => {
    const [go, other] = i.options.filter(option => !LEAVES_IT.test(option))
    const isAnsweredByOnePress = i.kind === 'question' && !i.startsMilestone && !i.points && !i.dialog
    const isOnlyGo = go !== undefined && other === undefined && givesTheGo(withoutBranch(go), step)

    return isOnlyGo && isAnsweredByOnePress && namesStep(withoutBranch(i.ask), step)
      ? [{ step, id: i.id, option: go }]
      : []
  })

  return asks.length === 1 ? (asks[0] ?? null) : null
}

/** Whether the person would miss something of question `i` with only the button that gives `go`. */
const saysMoreThanItsAsk = (i: Item, go: string): boolean =>
  i.helps.length > 0 ||
  (i.rec !== null && i.rec !== go) ||
  [i.context, i.instructions, i.optionDescriptions, i.optionPreviews, i.previewPage, i.isDesignChoice].some(Boolean)

/** The open questions that a button of the offer's open row stands for, so they need no row of their own. */
export function asksOnOfferRow(ledger: Ledger): Item[] {
  const stepAsks = ledger.items.find(i => i.startsMilestone !== undefined)?.stepAsks ?? []

  return stepAsks.length === 0
    ? []
    : ledger.items.filter(i => stepAsks.some(ask => ask.id === i.id && !saysMoreThanItsAsk(i, ask.option)))
}

/**
 * `u` without the NEW and TODO lines that only ask for the go on milestone `name`, with each ASKED line pointing at the
 * line it named.
 */
function withoutRepeats(u: Update, name: string): Update {
  const isRepeat = (ask: string) => namesStart(ask, name)
  const todos = u.todos.filter(work => !isRepeat(work))
  const places = u.added.flatMap((a, place) => (asksForTheGo(a) && isRepeat(a.ask) ? [] : [place]))
  const asked = u.asked.flatMap(a => {
    if (typeof a.item === 'string') return [a]
    const item = places.indexOf(a.item)

    return item < 0 ? [] : [{ ...a, item }]
  })

  return { ...u, asked, todos, added: places.flatMap(place => u.added[place] ?? []) }
}

/** The answer the person gave the offer's row with a press, while its close record is kept. */
const answerTo = (ledger: Ledger, id: string): string | undefined =>
  ledger.closed.findLast(c => c.id === id && c.how === 'answered')?.outcome

/** The other step of the offer that `press` took, on the offer's row or on the question that asked for its go. */
function stepTaken(ledger: Ledger, item: Item, press: Exchange['press']): string | undefined {
  return item.stepAsks?.find(ask => ask.id === press?.id)?.step ?? answerTo(ledger, item.id)
}

/** The lines `toolActivity` and `dialogActivity` give a call of the inbox and a question to the person. */
const NO_WORK = /^(?:called inbox__|asked the user in a dialog)/

/** Whether the person's typed words started the turn of `x` and the agent did work in it, which may be the milestone's. */
const isWorkOnTypedWords = ({ person, press, activity }: ReadTurn): boolean =>
  person !== null && press === null && activity.some(line => !NO_WORK.test(line))

/** What the offer needs of a turn the inbox model read. */
type ReadTurn = Pick<Exchange, 'person' | 'press' | 'activity'>

/**
 * The offer once the inbox model read a later reply that made none. It is over when that turn worked on what the person
 * typed. The other steps were the earlier reply's, so they go, unless the turn answered a press on one of them or on
 * the row.
 */
export function withOfferOlder(ledger: Ledger, x: ReadTurn): Ledger {
  const offer = ledger.milestoneOffer
  if (!offer) return ledger
  const { item } = offer
  if (isWorkOnTypedWords(x)) return { ...ledger, milestoneOffer: { ...offer, isFromLastReply: false, isOver: true } }
  const isAboutOffer = x.press !== null && [item.id, ...(item.stepAsks ?? []).map(ask => ask.id)].includes(x.press.id)
  const taken = stepTaken(ledger, item, x.press)
  const options = isAboutOffer ? item.options.filter(option => option === START || option !== taken) : [START]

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
 * `ledger` with the offer in `u`, and `u` without the NEW lines that ask for the same go. An OFFER line that names no
 * milestone still to start changes nothing. A milestone whose offer the person dismissed is not offered again.
 */
export function withOfferRead(
  ledger: Ledger,
  u: Update,
  x: ReadTurn & Pick<Exchange, 'turn'>,
  now: number,
): { ledger: Ledger; update: Update } {
  const older = withOfferOlder(ledger, x)
  const { turn, press } = x
  const { offer } = u
  const m = offer && agentPlan(ledger.overview).find(x => x.id === offer.id && x.status === 'queued')
  if (!offer || !m) return { ledger: older, update: u }
  const isDismissed = ledger.closed.some(c => c.how === 'dismissed' && c.item?.startsMilestone === m.id)
  if (isDismissed) return { ledger: older, update: withoutRepeats(u, m.name) }
  const kept = rowKept(ledger, m.id)
  const taken = kept ? stepTaken(ledger, kept, press) : undefined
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
  const milestoneOffer: MilestoneOffer = { item, turn, at: now, isFromLastReply: true }
  const nextId = kept ? ledger.nextId : ledger.nextId + 1

  return {
    ledger: { ...ledger, milestoneOffer, nextId },
    update: withoutRepeats(u, m.name),
  }
}
