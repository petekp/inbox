import type { Closed, ClosedFinding, Finding, Item, Ledger } from '../../types'
import { restates } from './ask-match'
import { keyWords } from './ask-words'
import type { Host } from './model-text'
import { questionNumbers } from './question-numbers'

export const MAX_CLOSED = 12

/** `number` is the one the question's title shows, if it has one. */
export function closedRecord(item: Item, closing: Closing, now: number, number?: number): Closed {
  const { id, kind, ask, label } = item

  return { id, kind, ask, ...(label ? { label } : {}), ...(number ? { number } : {}), ...closing, at: now, item }
}

function closedFindingRecord(finding: Finding, closing: Closing, now: number, askedAs?: string): ClosedFinding {
  const { askedAs: _earlier, ...rest } = finding

  return { ...rest, ...(askedAs ? { askedAs } : {}), ...closing, closedAt: now }
}

/**
 * Closes an open item or finding for the agent: one the user answered in their
 * own message, with that answer as its outcome, or one that is done or no
 * longer applies, with the agent's reason. A finding moves to
 * `closedFindings` the same way. `closed` is null when no open one has the id.
 * Its `how` is the stored value 'claude' for either agent. An item's record also says the agent closed it.
 * An answer that reads as work done or overtaken, as "Superseded", is the agent's reason, not the user's answer.
 */
export function closeByAgent(
  host: Host,
  ledger: Ledger,
  id: string,
  how: { answer: string } | { reason: string },
  now: number,
): { ledger: Ledger; closed: { item: Item } | { finding: Finding } | null } {
  const text = 'answer' in how ? how.answer : how.reason
  const isAnswer = 'answer' in how && !isWorkOutcome(how.answer)
  const closing: Closing = isAnswer
    ? { how: 'answered', outcome: text }
    : { how: 'claude', outcome: `closed by ${host.agent}: ${text}` }
  const item = ledger.items.find(i => i.id === id)
  if (item) return { ledger: closeItem(ledger, id, { ...closing, closedBy: 'agent' }, now), closed: { item } }
  const finding = ledger.findings.find(f => f.id === id)
  if (finding) return { ledger: closeFinding(ledger, id, closing, now), closed: { finding } }

  return { ledger, closed: null }
}

/** The question or task the agent closed with a reason, which a later answer from the user can still give an outcome. */
export function agentClosedAsk(ledger: Ledger, id: string): Closed | null {
  const closed = ledger.closed.findLast(c => c.id === id)

  return closed?.how === 'claude' ? closed : null
}

/**
 * Gives a question or task the agent closed with a reason the user's answer, which arrived after that close. The row
 * stays closed, now as answered at `now`, and a finding the question replaced reopens when the answer puts the work
 * off, as `closeItem` does. Null when no such row has the id, or when the answer is an outcome of work.
 */
export function answerAgentClose(
  ledger: Ledger,
  id: string,
  answer: string,
  now: number,
): { ledger: Ledger; closed: Closed } | null {
  const closed = agentClosedAsk(ledger, id)
  if (!closed || isWorkOutcome(answer)) return null
  const { replyOnItsWayAt: _replyOnItsWayAt, ...rest } = closed
  const answered: Closed = { ...rest, how: 'answered', outcome: answer, at: now }
  const closedList = [...ledger.closed.filter(c => c !== closed), answered]
  const findings = ledger.findings.map(f =>
    f.reopenedBy === id && f.reopenedAt === closed.at ? { ...f, reopenedAt: now } : f,
  )

  return { ledger: reopenAskedFindings({ ...ledger, findings, closed: closedList }, [answered]), closed: answered }
}

type Closing = Pick<Closed, 'how' | 'outcome' | 'closedBy'>

export function closeItem(ledger: Ledger, id: string, closing: Closing, now: number): Ledger {
  const number = questionNumbers(ledger, ledger.turn + 1).get(id)
  const records = ledger.items.filter(i => i.id === id).map(i => closedRecord(i, closing, now, number))

  return reopenAskedFindings(
    { ...ledger, items: ledger.items.filter(i => i.id !== id), closed: [...ledger.closed, ...records] },
    records,
  )
}

/** `askedAs` is the id of the item that replaces the finding, kept on its close record. */
export function closeFinding(ledger: Ledger, id: string, closing: Closing, now: number, askedAs?: string): Ledger {
  const finding = ledger.findings.find(f => f.id === id)
  if (!finding) return ledger

  return {
    ...ledger,
    findings: ledger.findings.filter(f => f.id !== id),
    closedFindings: [...ledger.closedFindings, closedFindingRecord(finding, closing, now, askedAs)],
  }
}

const SHARED_TITLE_WORDS = 2
const PUT_OFF = /\b(?:not (?:now|yet)|for later|put (?:it |this )?off|postpone|defer)/i
/** "Later" with at most two words before it, as "Maybe later", and not an answer that uses the word, as "Node 22 or later". */
const LATER = /^\W*(?:[\w'’]+\W+){0,2}later\W*$/i
/** A deferral the outcome rules out, as "Do not defer it". */
const NOT_PUT_OFF = /\b(?:do not|don['’]?t|never)\s+(?:defer\w*|postpone\w*|put (?:it |this )?off)/gi

function putsOff(outcome: string): boolean {
  const rest = outcome.replace(NOT_PUT_OFF, '')

  return PUT_OFF.test(rest) || LATER.test(rest)
}

/** A close that leaves the work undone: the person dismissed it, it expired or no longer applies, or they put it off. */
function leavesWorkOpen(c: Pick<Closed, 'how' | 'outcome'>): boolean {
  return c.how !== 'done' && (isLapsed(c) || putsOff(c.outcome))
}

/**
 * Reopens every finding that a question now closed without the work done had replaced, apart from one the person
 * dismissed. Undo uses both the item and the closing time to find those findings again.
 */
export function reopenAskedFindings(ledger: Ledger, closes: Closed[]): Ledger {
  return closes.filter(leavesWorkOpen).reduce((l, c) => {
    const replaced = new Set(l.closedFindings.filter(f => f.askedAs === c.id && f.how !== 'dismissed').map(f => f.id))
    const reopened = [...replaced].reduce(reopenFinding, l)

    return {
      ...reopened,
      findings: reopened.findings.map(f => {
        if (!replaced.has(f.id)) return f
        const { askedAs: _askedAs, ...rest } = f

        return { ...rest, reopenedAt: c.at, reopenedBy: c.id }
      }),
    }
  }, ledger)
}

function prNumbers(text: string): Set<string> {
  return new Set([...text.matchAll(/(?:#|\bPR\s*#?|\/pull\/)(\d+)/gi)].map(m => m[1]!))
}

/**
 * Whether an item asks about a finding: its label is the finding's id, or its ask restates the finding's title or
 * detail or both name a pull request number. A claimed link (the inbox model's ASKED line) also passes when the ask shares
 * two key words with the title.
 */
export function asksAbout(item: Pick<Item, 'ask' | 'label'>, finding: Finding, isClaimed = false): boolean {
  if (item.label === finding.id) return true
  if (restates(finding.title, item.ask) || restates(finding.detail, item.ask)) return true
  if (isClaimed) {
    const known = keyWords(finding.title)
    if ([...keyWords(item.ask)].filter(w => known.has(w)).length >= SHARED_TITLE_WORDS) return true
  }
  const itemPrs = prNumbers(`${item.label ?? ''} ${item.ask}`)

  return [...prNumbers(`${finding.title} ${finding.detail}`)].some(n => itemPrs.has(n))
}

/**
 * Cuts each closed list to its newest MAX_CLOSED records. It keeps every older record whose id is in `keep`, and every
 * record the person dismissed, so the agent cannot record a dismissed row as a new one, and can open it again by its id.
 * closeItem, closeFinding and applyUpdate do not cut, so each host runs this on every ledger it commits. The pull
 * request rows, which the agent is not told of, count by themselves, so they push out no record it reads.
 */
export function pruneClosed(ledger: Ledger, keep: ReadonlySet<string>): Ledger {
  const pruned = <T extends Pick<Closed, 'id' | 'how' | 'declinedNeeds'> & { askedAs?: string }>(
    records: T[],
    linked?: ReadonlySet<string>,
  ) => {
    if (records.length <= MAX_CLOSED) return records
    return records.filter(
      (r, n) =>
        n >= records.length - MAX_CLOSED ||
        keep.has(r.id) ||
        r.how === 'dismissed' ||
        Object.values(r.declinedNeeds ?? {}).some(needs => needs.length > 0) ||
        (r.askedAs !== undefined && linked?.has(r.askedAs)),
    )
  }
  const isPrRow = (c: Closed) => c.item?.prAsk !== undefined
  const agentCloses = ledger.closed.filter(c => !isPrRow(c))
  const keptCloses = new Set([...pruned(agentCloses), ...pruned(ledger.closed.filter(isPrRow))])
  const closed = keptCloses.size === ledger.closed.length ? ledger.closed : ledger.closed.filter(c => keptCloses.has(c))
  const linked =
    ledger.closedFindings.length > MAX_CLOSED ? new Set([...ledger.items, ...closed].map(item => item.id)) : undefined
  const closedFindings = pruned(ledger.closedFindings, linked)

  return closed === ledger.closed && closedFindings === ledger.closedFindings
    ? ledger
    : { ...ledger, closed, closedFindings }
}

/** The number in an agent's id, such as "i12", which goes up with each new record. A pull request's row has none. */
function idNumber(id: string): number {
  return Number(id.match(/^[a-z]+(\d+)$/i)?.[1] ?? Number.NaN)
}

/**
 * Order matters: answerNote reads the batch by position, and expireOpen
 * closes the oldest items the inbox model added first.
 */
export function inIdOrder<T extends { id: string }>(open: T[], entry: T): T[] {
  const at = open.findIndex(x => idNumber(x.id) > idNumber(entry.id))

  return at < 0 ? [...open, entry] : [...open.slice(0, at), entry, ...open.slice(at)]
}

/**
 * Reopens a closed item from the item its close record kept, and removes the
 * record. Unchanged when the item is open, or no record of it kept the item.
 * The open findings its close gave back close again as replaced by it. One of them the person has dismissed since stays
 * dismissed, and its `askedAs` names the item again.
 */
export function reopenItem(ledger: Ledger, id: string): Ledger {
  const record = ledger.closed.findLast(c => c.id === id)
  const item = record?.item
  if (!record || !item || ledger.items.some(i => i.id === id)) return ledger
  const restored = (f: Finding) => f.reopenedBy === id && f.reopenedAt === record.at
  const reopened = {
    ...ledger,
    items: inIdOrder(ledger.items, item),
    closed: ledger.closed.filter(c => c.id !== id),
    closedFindings: ledger.closedFindings.map(f => (f.how === 'dismissed' && restored(f) ? { ...f, askedAs: id } : f)),
  }

  return reopened.findings
    .filter(restored)
    .reduce((l, f) => closeFinding(l, f.id, { outcome: `asked as ${id}`, how: 'update' }, record.at, id), reopened)
}

/** Reopens a closed finding and removes its close record. Unchanged when it is open or has no record. */
export function reopenFinding(ledger: Ledger, id: string): Ledger {
  const record = ledger.closedFindings.findLast(f => f.id === id)
  if (!record || ledger.findings.some(f => f.id === id)) return ledger
  const { how: _how, outcome: _outcome, closedAt: _closedAt, ...finding } = record

  return {
    ...ledger,
    findings: inIdOrder(ledger.findings, finding),
    closedFindings: ledger.closedFindings.filter(f => f.id !== id),
  }
}

export const OVERTAKEN_OUTCOMES = 'no longer applies|replaced|superseded|moot'
const OVERTAKEN = new RegExp(`^(?:closed by \\w+: )?(?:${OVERTAKEN_OUTCOMES})`, 'i')
/** The close outcomes that are not the person's answer: the ledger prompt's "done:" and "no longer applies:", and the words `closedState` reads as overtaken. */
const WORK_OUTCOME = new RegExp(`^\\s*(?:done\\s*:|(?:${OVERTAKEN_OUTCOMES}|no longer relevant|dealt with)\\b)`, 'i')

export function isWorkOutcome(outcome: string): boolean {
  return WORK_OUTCOME.test(outcome)
}

export type ClosedState = 'handled' | 'dismissed' | 'lapsed'

export function closedState(d: Pick<Closed, 'how' | 'outcome'>): ClosedState {
  if (d.how === 'dismissed') return 'dismissed'
  if (d.how === 'expired') return 'lapsed'
  // The agent's close and the per-reply update write their own outcome, so only its wording says the work
  // overtook the item. An agent's close reads "closed by <agent>: <reason>".
  const isOvertaken = OVERTAKEN.test(d.outcome)

  return (d.how === 'claude' || d.how === 'update') && isOvertaken ? 'lapsed' : 'handled'
}

/** When a closed item or finding closed. */
export function closedAt(c: Closed | ClosedFinding): number {
  return 'closedAt' in c ? c.closedAt : c.at
}

function isLapsed(d: Pick<Closed, 'how' | 'outcome'>): boolean {
  return closedState(d) !== 'handled'
}
