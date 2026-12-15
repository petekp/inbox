import type { Closed, ClosedFinding, Exchange, Finding, Item, Ledger, Press, PressKind } from '../../types'
import {
  dismissedFindingOf,
  isQuestionBack,
  matchOpen,
  raisesOnly,
  recommendedOption,
  repeatsClosed,
  repeatsSettled,
  repeatedBelow,
  repeatsSubject,
  restates,
  sameAsk,
} from './ask-match'
import type { AskBelow } from './ask-match'
import { namesSubject } from './ask-subject'
import { asksAbout, closedRecord, closeFinding, reopenAskedFindings } from './ledger-close'
import { exchangeChecked, isAnswerForOther, isPersonsAnswer, repeatsEarlierOutcome } from './ledger-update-checks'
import { changesDialogQuestion, withOptions } from './record-update'
import { todoAsk, withdrawsRec, withHelp, withRecordedHelps } from './reply-parse'
import type { Update } from './reply-parse'

const MAX_OPEN = 20
const STALE_AFTER = 12
/**
 * A "no longer applies" close whose reason says nothing made the item moot, as "not related to this exchange". The
 * rule asks for what made it moot, and Sonnet at low effort writes these for unrelated items it should leave open.
 */
const UNFOUNDED_MOOT =
  /^no longer applies:.*(\b(not|never) (related|relevant|addressed|mentioned|discussed|answered|raised|part of)\b|\bunrelated\b|\b(still|stays) open\b|\boutside (the|this)\b|\bnothing\b.*\b(touch|address|mention|relate))/i
/**
 * A FIXED outcome that says the person put the finding off rather than that a change fixed it. systemText says to
 * write no FIXED line then, and the finding stays open until the person dismisses it.
 */
const PUT_OFF =
  /^\s*(?:(?:the )?(?:user|person) )?(?:dismissed|declined|deferred (?:to|until|till|for)|postponed|put (?:it )?off|set aside|not now|later\b|can wait|won'?t fix|skipped)|\b(?:user|person) (?:said|says|asked|wants|chose|decided|declined|dismissed|deferred|put it off)\b/i
export const EXPIRED = 'expired, unanswered'
const MAX_FINDINGS = 30

/** The recommendation of a question asked again: the stated one when it names one of `options`, else the old one when it still does. */
function restatedRec(options: string[], old: string | null, stated: string | null): string | null {
  return recommendedOption(options, stated) ?? recommendedOption(options, old)
}

/** `item` with recommendation `rec`, and `reason` as its reason when given. A reason given for another option is dropped. */
function withRec(item: Item, rec: string | null, reason?: string): Item {
  const { recReason, ...rest } = item
  const kept = reason ?? (rec === item.rec ? recReason : undefined)

  return { ...rest, rec, ...(rec && kept ? { recReason: kept } : {}) }
}

/** The kind of each press that sends a message. A Talk press asks about its row, which its reply leaves open. */
const SENT_PRESS_KINDS: Record<Press['action'], PressKind> = {
  answer: 'mark',
  explain: 'talk',
  compare: 'talk',
  run: 'handoff',
  done: 'mark',
}

export function applyExchangeUpdate(
  ledger: Ledger,
  update: Update,
  exchange: Exchange,
  now: number,
  promptAt: number,
  below: readonly AskBelow[] = [],
): Ledger {
  const press = exchange.press
  const talkedAboutId = press && SENT_PRESS_KINDS[press.action] === 'talk' ? press.id : null
  const checked = exchangeChecked(ledger, update, [exchange])
  const closed = checked.closed.filter(c => c.id !== talkedAboutId)

  return applyUpdate(ledger, { ...checked, closed }, now, exchange.turn, promptAt, below)
}

/**
 * Applies a catch-up's answer, checked against `read`: the conversation it covers, as `conversationRead` gives it, or
 * the exchanges it covers when there is no conversation to read. `promptAt` is when the catch-up began.
 */
export function applyCatchUp(
  ledger: Ledger,
  update: Update,
  read: readonly Pick<Exchange, 'person' | 'reply'>[],
  now: number,
  promptAt: number,
  below: readonly AskBelow[] = [],
): Ledger {
  return applyUpdate(ledger, exchangeChecked(ledger, update, read), now, ledger.turn, promptAt, below)
}

/**
 * `u` without the questions and tasks it would add, for a delegate session, whose asks go to the session that started
 * it. Its other lines still apply.
 */
export function withoutNewAsks(u: Update): Update {
  return { ...u, added: [], todos: [] }
}

/**
 * `promptAt` is when the update's prompt was built. A NEW line that repeats an
 * item closed since then is dropped: the person answered it while the model ran.
 * An item the agent recorded or changed since then keeps what it recorded: CLOSED and UPDATE lines, and NEW lines that
 * restate it, change nothing, since the model read the item as it was.
 * The agent closes the items it recorded with its close tool, so a CLOSED line
 * closes one of those only with the person's answer. An answer meant for
 * another open item, as `isAnswerForOther` says, closes nothing. A question back is not an
 * answer, so it closes no question. A close of work done that copies an earlier
 * close's outcome closes nothing, as `repeatsEarlierOutcome` says. A NEW or TODO line whose ask names no subject,
 * as `namesSubject` says, adds nothing. Nor does one that repeats an open ask of a session under this one, one of
 * `below`, as `repeatedBelow` says: that session asks the person itself.
 */
export function applyUpdate(
  ledger: Ledger,
  u: Update,
  now: number,
  turn: number,
  promptAt = now,
  below: readonly AskBelow[] = [],
): Ledger {
  const optionsOf = (c: Update['updated'][number]) => c.options ?? ledger.items.find(i => i.id === c.id)?.options ?? []
  const stillAsked = new Set(
    u.updated.filter(c => c.options || (c.rec && !withdrawsRec(c.rec, optionsOf(c)))).map(c => c.id),
  )
  const isPutOffFinding = (c: Update['closed'][number]) =>
    ledger.findings.some(f => f.id === c.id) && PUT_OFF.test(c.outcome)
  const isRecordedSince = (i: Item) => (i.reportedAt ?? 0) > promptAt || (i.from === 'record' && (i.at ?? 0) > promptAt)
  const recordedSince = new Set(ledger.items.filter(isRecordedSince).map(i => i.id))
  const closing = new Map(
    u.closed
      .filter(c => !stillAsked.has(c.id) && !recordedSince.has(c.id))
      .filter(c => !UNFOUNDED_MOOT.test(c.outcome) && !isPutOffFinding(c))
      .map(c => [c.id, c.outcome]),
  )
  const updated = u.updated.filter(c => !recordedSince.has(c.id))
  const closed = [...ledger.closed]
  const items: Item[] = []
  for (const item of ledger.items) {
    const outcome = closing.get(item.id)
    const helps = u.helped.filter(h => h.id === item.id).reduce((all, h) => withHelp(all, h.help), item.helps)
    const isQuestionBackOutcome = outcome !== undefined && item.kind === 'question' && isQuestionBack(outcome)
    const isAnswer = outcome !== undefined && isPersonsAnswer(outcome)
    const isClosing =
      outcome !== undefined &&
      !isQuestionBackOutcome &&
      !repeatsEarlierOutcome(closed, { id: item.id, outcome }) &&
      (isAnswer ? !isAnswerForOther(item, outcome, ledger.items) : item.from !== 'record')
    if (isClosing) closed.push(closedRecord(item, { outcome, how: 'update' }, now))
    else items.push(withUpdate({ ...item, helps }, updated))
  }
  const recordedThisTurn = new Set(
    [...ledger.items, ...ledger.closed.flatMap(c => c.item ?? [])]
      .filter(i => i.from === 'record' && i.turn === turn)
      .map(i => i.kind),
  )

  let nextId = ledger.nextId
  let added = 0
  const addedIds: (string | null)[] = []
  const created = new Set<string>()
  for (const [place, a] of u.added.entries()) {
    if (repeatsClosed(ledger.closed, a, promptAt, ledger.closedFindings) || repeatedBelow(below, a.ask)) {
      addedIds.push(null)
      continue
    }
    const at = matchOpen(items, a, created)
    const restated = items[at]
    if (restated && recordedSince.has(restated.id)) {
      addedIds.push(restated.id)
      continue
    }
    if (restated) {
      const isRecKept = restated.from === 'record' && u.unsaidRecs?.has(place) === true
      const isNewResults = restated.kind === 'task' && restated.options.length === 0 && a.options.length > 0
      items[at] = {
        ...withRec(restated, isRecKept ? restated.rec : restatedRec(restated.options, restated.rec, a.rec)),
        ...(isNewResults ? { options: a.options } : {}),
        helps: a.helps.reduce((all, h) => withHelp(all, h), restated.helps),
        ...(a.isDesignChoice ? { isDesignChoice: true } : {}),
      }
      addedIds.push(restated.id)
      continue
    }
    if (recordedThisTurn.has(a.kind) || !namesSubject(a.ask)) {
      addedIds.push(null)
      continue
    }
    items.push({ ...a, id: `i${nextId}`, turn, at: now, from: 'update' })
    addedIds.push(`i${nextId}`)
    created.add(`i${nextId}`)
    nextId += 1
    added += 1
  }
  for (const work of u.todos) {
    const todo = {
      kind: 'question' as const,
      label: null,
      ask: todoAsk(work),
      options: ['Proceed', 'Not yet'],
      rec: null,
    }
    const isKnown =
      items.some(i => restates(i.ask, work)) ||
      ledger.findings.some(f => restates(f.title, work)) ||
      repeatsClosed(ledger.closed, { ...todo, helps: [] }, promptAt) ||
      repeatedBelow(below, work) !== undefined
    if (isKnown || !namesSubject(work)) continue
    items.push({ ...todo, helps: [], id: `i${nextId}`, turn, at: now, from: 'update' })
    nextId += 1
    added += 1
  }

  const kept = items.filter(i => i.from === 'record' || turn - i.turn <= STALE_AFTER).slice(-MAX_OPEN)
  for (const i of items) if (!kept.includes(i)) closed.push(closedRecord(i, { outcome: EXPIRED, how: 'expired' }, now))

  const askedBy = new Map<string, string>()
  for (const a of u.asked) {
    const id = typeof a.item === 'number' ? addedIds[a.item] : a.item
    const asker = kept.find(i => i.id === id)
    const finding = ledger.findings.find(f => f.id === a.id)
    if (asker && finding && asksAbout(asker, finding, true)) askedBy.set(a.id, asker.id)
  }
  for (const i of kept.filter(i => created.has(i.id)))
    for (const f of ledger.findings) if (!askedBy.has(f.id) && asksAbout(i, f)) askedBy.set(f.id, i.id)
  const { findings, closedFindings } = ledger.findings.reduce((l, f) => {
    const asker = askedBy.get(f.id)
    const outcome = closing.get(f.id)
    const isRepeat =
      outcome !== undefined && repeatsEarlierOutcome([...closed, ...l.closedFindings], { id: f.id, outcome })
    if (outcome !== undefined && !isRepeat) return closeFinding(l, f.id, { outcome, how: 'update' }, now)

    return asker ? closeFinding(l, f.id, { outcome: `asked as ${asker}`, how: 'update' }, now, asker) : l
  }, ledger)

  return reopenAskedFindings(
    {
      ...ledger,
      items: kept,
      closed,
      findings,
      closedFindings,
      nextId,
      batchTurn: added > 0 ? turn : ledger.batchTurn,
      updates: ledger.updates + 1,
    },
    closed.slice(ledger.closed.length),
  )
}

/**
 * `item` with the last UPDATE line `updated` has for it. New options drop what belonged to the old ones, as a record's
 * do, and a recommendation that is not one of them. A line that would change the ask or options of a question that
 * copies a dialog question is about another question, so it changes nothing.
 */
function withUpdate(item: Item, updated: Update['updated']): Item {
  const change = updated.findLast(c => c.id === item.id)
  if (!change || item.kind !== 'question') return item
  const options = change.options ?? item.options
  const ask = change.options && change.ask ? change.ask : item.ask
  if (changesDialogQuestion(item, { ask, options })) return item
  const asked = withOptions({ ...item, ask }, options)

  return withRec(
    asked,
    withdrawsRec(change.rec, asked.options) ? null : restatedRec(asked.options, asked.rec, change.rec),
  )
}

/**
 * Adds a finding Claude recorded. One whose title matches an open finding, or
 * rewords an open item's ask, is skipped, so one thing shows in one list. So is
 * one that repeats a finding or an ask the person dismissed (`dismissed` is that record) as
 * `repeatsSubject` says; a finding that expired
 * or was closed as fixed can be recorded again. When the list is full, the
 * oldest finding closes as expired to make room.
 */
export function addFinding(
  ledger: Ledger,
  finding: Omit<Finding, 'id'>,
): {
  ledger: Ledger
  id: string
  isAdded: boolean
  expired: Finding | null
  dismissed: Pick<Closed, 'id' | 'outcome'> | null
} {
  const same =
    ledger.findings.find(f => sameAsk(f.title, finding.title)) ?? ledger.items.find(i => restates(i.ask, finding.title))
  if (same) return { ledger, id: same.id, isAdded: false, expired: null, dismissed: null }
  const dismissed =
    ledger.closedFindings.findLast(f => f.how === 'dismissed' && repeatsSubject(f.title, finding.title)) ??
    ledger.closed.findLast(c => c.how === 'dismissed' && raisesOnly(c.ask, finding.title)) ??
    null
  if (dismissed) return { ledger, id: dismissed.id, isAdded: false, expired: null, dismissed }
  const id = `f${ledger.nextId}`
  const expired = ledger.findings.length >= MAX_FINDINGS ? ledger.findings[0]! : null
  const room = expired ? closeFinding(ledger, expired.id, { how: 'expired', outcome: 'list full' }, finding.at) : ledger

  return {
    ledger: { ...room, findings: [...room.findings, { ...finding, id }], nextId: ledger.nextId + 1 },
    id,
    isAdded: true,
    expired,
    dismissed: null,
  }
}

type AgentItemResult =
  | { ledger: Ledger; is: 'added'; id: string; expired: Item | null }
  /** `newRec` is the recommendation the record changed the item to, or null when it kept the item's own. */
  | {
      ledger: Ledger
      is: 'open'
      id: string
      addedSteps: number
      /** Whether the record gave its options to an open task that had none. */
      isNewOptions: boolean
      isNewlyMarked: boolean
      newRec: string | null
      isNewReason: boolean
    }
  /** `record` is the closed item it repeats, or the dismissed finding it raises again. */
  | { ledger: Ledger; is: 'closed'; record: Closed | ClosedFinding }

function optionsKey(options: readonly string[]): string {
  return options
    .map(o => o.trim().toLowerCase())
    .toSorted()
    .join('\n')
}

/**
 * The closed item or dismissed finding that `candidate` asks again, which the agent may not ask again unless the user
 * brings it up. An item that expired or that the agent closed may be asked again. So may one the inbox closed when
 * `candidate` gives other options and the outcome picked none of the old or new ones, as when the user put off a
 * placeholder question until a concrete one came.
 */
export function settledRepeatOf(
  ledger: Pick<Ledger, 'closed' | 'closedFindings'>,
  candidate: Update['added'][number],
): Closed | ClosedFinding | undefined {
  const isPutOff = (c: Closed) => {
    const before = c.item?.options ?? []
    const isOtherChoice = candidate.options.length > 0 && optionsKey(candidate.options) !== optionsKey(before)

    return isOtherChoice && recommendedOption([...before, ...candidate.options], c.outcome) === null
  }
  const isAskable = (c: Closed) => c.how === 'expired' || c.how === 'claude' || (c.how === 'update' && isPutOff(c))

  return (
    ledger.closed.findLast(c => !isAskable(c) && repeatsSettled(c, candidate)) ??
    dismissedFindingOf(ledger.closedFindings, candidate.ask)
  )
}

/**
 * Adds a question or task the agent recorded. One that an open item restates adds its steps and its design-choice mark
 * to that item, gives it the recommendation when that names one of the item's options, and stamps its `reportedAt`.
 * One that repeats a closed item is skipped, unless `settledRepeatOf` says it may be asked again. So is one that raises
 * a finding the person dismissed.
 * The list keeps its newest MAX_OPEN items. A finding the new ask restates closes, so one thing shows in one list.
 */
export function addAgentItem(
  ledger: Ledger,
  entry: Pick<Item, 'kind' | 'ask' | 'options' | 'rec' | 'recReason' | 'helps' | 'isDesignChoice'>,
  now: number,
): AgentItemResult {
  const candidate = { ...entry, label: null }
  const recordedThisTurn = new Set(ledger.items.filter(i => i.turn === ledger.turn).map(i => i.id))
  const open = matchOpen(ledger.items, candidate, recordedThisTurn)
  const openItem = ledger.items[open]
  if (openItem) {
    const helps = withRecordedHelps(openItem.helps, entry.helps)
    const isDesignChoice = openItem.isDesignChoice === true || entry.isDesignChoice === true
    const rec = restatedRec(openItem.options, openItem.rec, entry.rec)
    const reason =
      entry.recReason && rec === recommendedOption(openItem.options, entry.rec) ? entry.recReason : undefined
    const isNewOptions = openItem.kind === 'task' && openItem.options.length === 0 && entry.options.length > 0
    const options = isNewOptions ? entry.options : openItem.options
    const reported = { ...withRec(openItem, rec, reason), options, helps, isDesignChoice, reportedAt: now }
    const items = ledger.items.map(i => (i === openItem ? reported : i))

    return {
      ledger: { ...ledger, items },
      is: 'open',
      id: openItem.id,
      addedSteps: helps.length - openItem.helps.length,
      isNewOptions,
      isNewlyMarked: isDesignChoice && openItem.isDesignChoice !== true,
      newRec: rec !== openItem.rec ? rec : null,
      isNewReason: reason !== undefined && reason !== openItem.recReason,
    }
  }
  const repeated = settledRepeatOf(ledger, candidate)
  if (repeated) return { ledger, is: 'closed', record: repeated }

  const id = `i${ledger.nextId}`
  const items = [...ledger.items, { ...entry, label: null, id, turn: ledger.turn, at: now, from: 'record' as const }]
  const kept = items.slice(-MAX_OPEN)
  const dropped = items.filter(i => !kept.includes(i))
  const closed = [...ledger.closed, ...dropped.map(i => closedRecord(i, { outcome: EXPIRED, how: 'expired' }, now))]
  const asked = { ...entry, label: null }
  const restated = ledger.findings.filter(f => asksAbout(asked, f))
  const base: Ledger = { ...ledger, items: kept, closed, nextId: ledger.nextId + 1, batchTurn: ledger.turn }
  const next = reopenAskedFindings(
    restated.reduce((l, f) => closeFinding(l, f.id, { outcome: `asked as ${id}`, how: 'update' }, now, id), base),
    closed.slice(ledger.closed.length),
  )

  return { ledger: next, is: 'added', id, expired: dropped[0] ?? null }
}
