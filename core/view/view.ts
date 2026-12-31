import type {
  Ledger,
  LastAction,
  RowNote,
  Session,
  Turns,
  Closed,
  ClosedFinding,
  Item,
  Finding,
  PrAsk,
  PrViews,
} from '../../types'
import { closedAt, reopenFinding, reopenItem, closedState } from '../domain/ledger-close'
import { heldWorkOf } from './status-goal-page'
import { questionNumbers } from '../domain/inbox-text'
import { capitalized } from '../domain/press-labels'
import { isReplyAction } from '../domain/presses'
import { baseName } from '../domain/open-targets'
import { stepsOf } from '../domain/help-steps'
import type { SessionPrs } from '../domain/help-steps'
import type { OtherMachine } from '../domain/other-machine'
import { lastThere } from './other-machine-last'
import { isFixSent, isHandedOff, isSendLost, isUnconfirmedSendRunning } from '../domain/last-actions'
import { hasResponded } from '../domain/responses'
import { isHeldHandoff, isHeldSend } from './pressed'
import { rowPresses } from './row-presses'
import { FINDING_GROUPS } from './help'
import {
  canCancelHeld,
  isSettledInPlace,
  canUndoClose,
  isUndoLeft,
  pendingDeliveryAt,
  earliestOf,
  lastCameAt,
} from './timing'
import type { ListInput, TimeAway } from './timing'
import { closedRowState, optionDescriptionsOf, isWaitingRow, shortOutcome, holdsUpLineOf, ROW_COPY } from './rows'
import type { RowView, RowState, SettledState } from './rows'
import { doneLabel, feedbackOf, fixLabel, feedbackIn, pressLabel, pressUnderWaySince, rowAgeAt } from './feedback'
import type { ShownTab } from './tabs'
import type { StatusPage } from './status-page'
import type { LedgerSync } from './sync-state'
import { actionsOf } from './action-plan'
import { needsYouOrder } from './needs-you'
import { pointLinesOf } from './point-lines'
import { prAskPresses } from './pr-ask-press'
import { isWorkOut, prAskLines } from './pr-ask-row'
import { isWholePrSend } from './pr-press'
import { sendingIds } from '../domain/point-sends'

/** `error`: why the asks and findings may be missing some, as the line under the tabs says it, or null. */
type ItemStatus = { error: string | null }

export type ViewInput = {
  ledger: Ledger
  lastActions: Record<string, LastAction>
  /** The messages sent and not yet matched to a prompt, which tell a send still running from one that may be lost. */
  sent: Session['sent']
  notes: Record<string, RowNote>
  turns: Turns
  sessionPrs: SessionPrs
  /** The PRs as a fetch last read them, which the rows of the PRs that need the person draw. */
  prViews?: PrViews['views']
  /** The Herdr machine the session runs on, when a look on another computer shows it. Other looks pass none. */
  otherMachine?: OtherMachine | null
  /** How long a settled row offers Undo. */
  settleWindowMs: number
  status: ItemStatus
  now: number
  /** The rows a reply in progress holds, from `heldReplies`: each row's id, and when its reply began. */
  replies: Record<string, number>
  /** The rows whose draft holds words, from `draftedRows`. Only their held label says the draft is kept. */
  drafted?: string[]
  /** The held rows whose reply the person discarded: each row's id, and when. */
  discarded: Record<string, number>
  /**
   * When the look began showing the tab it shows, by opening the inbox on it or switching to it. Null while no look
   * shows the inbox.
   */
  shownSince: number | null
  /** The times since `shownSince` when the person could not see the tab. */
  timesAway?: TimeAway[]
  /** When the person last sent a message they typed, from `Session.presence`. */
  lastTypedMessageAt: number | null
  /** The person's latest run of input on the list the look shows. Null when the look knows of none. */
  listInput: ListInput | null
  /**
   * The settled rows and PRs whose Undo the look still shows, by id. The Codex tab times Undo from its own first read of
   * a row. The omp panel keeps the row visible while it waits for the host to answer Undo.
   */
  undoShown?: string[]
  /** The settled rows whose Undo press is out in the look, by id. They keep their `undo` action after Undo ends. */
  undoOut?: string[]
  /** The rows that draw collapsed, from `core/view/collapse.ts:collapsedRows`. */
  collapsed?: string[]
  /** Whether the look can scroll the conversation to a reply, which only the fullscreen Claude Code terminal can. */
  canScrollConversation?: boolean
}

export type InboxView = {
  needsYou: {
    count: number
    questions: RowView[]
    tasks: RowView[]
    /** The PRs that need the person, one row each, and one for a merge order. */
    prs: RowView[]
    /** When the oldest press still under way on a row of the tab began, or null. A settled row there that was in place then waits for it. */
    pressOutSince: number | null
  }
  findings: { count: number; rows: RowView[]; pressOutSince: number | null }
  status: ItemStatus
  /** The rows that draw collapsed, by id. Each look draws a collapsed row closed, even while it is selected. */
  collapsed: string[]
}

/** A settled row's state with `sentAt`, when its message is queued and the host has recorded when it left. */
const withSentAt = (state: SettledState, send: LastAction | undefined): SettledState => {
  const sentAt = send?.delivery?.state === 'queued' ? send.delivery.sentAt : undefined

  return sentAt !== undefined ? { ...state, sentAt } : state
}

export function inboxView({
  ledger,
  lastActions,
  sent,
  notes,
  turns,
  sessionPrs,
  prViews = {},
  settleWindowMs,
  status,
  now,
  replies,
  drafted = [],
  discarded,
  shownSince,
  timesAway,
  lastTypedMessageAt,
  listInput,
  undoShown,
  undoOut = [],
  collapsed = [],
  canScrollConversation = false,
  otherMachine = null,
}: ViewInput): InboxView {
  const actions = Object.entries(lastActions)
  const hasClosed = ledger.closed.length > 0 || ledger.closedFindings.length > 0
  const openIds = new Set<string>()
  const items = new Map<string, Item | undefined>()
  const findingIds = new Set<string>()
  if (hasClosed || actions.length > 0) {
    for (const item of ledger.items) {
      if (hasClosed) openIds.add(item.id)
      if (actions.length && !items.has(item.id)) items.set(item.id, item)
    }
    if (actions.length)
      for (const { id, item } of ledger.closed) {
        if (!items.has(id)) items.set(id, item)
      }
    for (const { id } of ledger.findings) {
      if (hasClosed) openIds.add(id)
      findingIds.add(id)
    }
    for (const { id } of ledger.closedFindings) findingIds.add(id)
  }

  const itemPresses: (number | null)[] = []
  const findingPresses: (number | null)[] = []
  for (const [id, last] of actions) {
    const isItem = items.has(id)
    const isFinding = findingIds.has(id)
    if (!isItem && !isFinding) continue
    const since = pressUnderWaySince(feedbackOf(id, last, undefined, turns, now, items.get(id)?.reportedAt))
    if (isItem) itemPresses.push(since)
    if (isFinding) findingPresses.push(since)
  }
  const placingOn = (pressOutSince: number | null) => ({
    shownSince,
    timesAway,
    lastTypedMessageAt,
    listInput,
    now,
    settleWindowMs,
    undoShown,
    pressOutSince,
  })
  const placingFor = {
    needsYou: placingOn(earliestOf(itemPresses)),
    findings: placingOn(earliestOf(findingPresses)),
  }
  /** A host that sends at once saves a message as unconfirmed while its send runs, and it is on its way until then. */
  const deliveryOf = (last: LastAction | undefined) =>
    last && isUnconfirmedSendRunning(last, sent) ? 'sending' : pendingDeliveryAt(last, now)
  const isInPlace = (id: string, at: number, canUndo: boolean, last?: LastAction, sentAt?: number) =>
    isSettledInPlace(
      { at, canUndo, delivery: deliveryOf(last), ...(sentAt !== undefined && { sentAt }) },
      findingIds.has(id) ? placingFor.findings : placingFor.needsYou,
      id,
    )
  const pressedSend = (c: Closed | ClosedFinding) => {
    const last = lastActions[c.id]

    return (c.how === 'answered' || c.how === 'done') && last?.kind === 'mark' && last.at === closedAt(c)
      ? last
      : undefined
  }
  /** When a Done close's message left. It leaves once its settle window passes and no turn runs (`doneWake`). */
  const doneSentAt = (c: Closed | ClosedFinding) => {
    const delivery = c.how === 'done' ? pressedSend(c)?.delivery : undefined
    return delivery && 'sentAt' in delivery ? delivery.sentAt : undefined
  }
  const isReplyAfter = (c: Closed | ClosedFinding, last: LastAction) =>
    isReplyAction(last.action) && last.kind !== 'mark' && last.at >= closedAt(c)
  /** A reply sent after the close that was not confirmed. While a draft still holds the row, the row stays held. */
  const unconfirmedReply = (c: Closed | ClosedFinding) => {
    const last = lastActions[c.id]

    return last !== undefined && isReplyAfter(c, last) && last.delivery?.state === 'unconfirmed' ? last : null
  }
  const replyAfter = (c: Closed | ClosedFinding) => {
    const last = lastActions[c.id]

    return last !== undefined &&
      isReplyAfter(c, last) &&
      last.delivery?.state !== 'failed' &&
      !(unconfirmedReply(c) && isHeld(c)) &&
      isInPlace(c.id, last.at, false, last)
      ? last
      : null
  }
  const isPressedAnswer = (c: Closed | ClosedFinding) =>
    c.how === 'answered' && lastActions[c.id]?.kind === 'mark' && lastActions[c.id]?.at === closedAt(c)
  const isOwnClose = (c: Closed | ClosedFinding) => c.how === 'done' || c.how === 'dismissed' || isPressedAnswer(c)
  const isAnswerHeld = (c: Closed | ClosedFinding) =>
    isPressedAnswer(c) && canCancelHeld(deliveryOf(lastActions[c.id]), closedAt(c), now, settleWindowMs)
  /** Whether a row stays for the words typed on it: ones typed before it closed for another reason, or a reply since that was lost. */
  const isHeld = (c: Closed | ClosedFinding) => {
    const since = replies[c.id]
    const last = lastActions[c.id]
    const isReplyLost = last !== undefined && isReplyAfter(c, last) && isSendLost(last, sent)

    return since !== undefined && (isReplyLost || (since <= closedAt(c) && !isOwnClose(c)))
  }
  const isDiscarded = (c: Closed | ClosedFinding) => (discarded[c.id] ?? -Infinity) >= closedAt(c)
  /** Whether a row the agent closed while its press was held stays in place, so Cancel can still take the press back. */
  const isHeldPressPlaced = (id: string) => {
    const last = lastActions[id]

    return last !== undefined && isHeldHandoff(last) && isInPlace(id, last.at, true, last)
  }
  const isPlaced = (c: Closed | ClosedFinding) => {
    const at = closedAt(c)

    return (
      isHeldPressPlaced(c.id) ||
      replyAfter(c) !== null ||
      (!isDiscarded(c) &&
        (isHeld(c) ||
          isInPlace(
            c.id,
            at,
            isAnswerHeld(c) || canUndoClose(c, at, now, settleWindowMs),
            pressedSend(c),
            doneSentAt(c),
          )))
    )
  }
  const placedItems = new Map(
    ledger.closed.filter(d => d.item && !openIds.has(d.id) && isPlaced(d)).map(d => [d.id, d] as const),
  )
  /** Whether a Fix that left has folded its finding. A held one keeps it, since Cancel can still take the Fix back. */
  const isFixSettled = (id: string) => {
    const last = lastActions[id]
    const hasLeft = isFixSent(last, sent) && !isHeldSend(last)

    return hasLeft && !isInPlace(id, last.at, isUndoLeft(last.at, now, settleWindowMs), last)
  }
  const placedFindings = new Map(
    ledger.closedFindings
      .filter(f => !openIds.has(f.id) && !isFixSettled(f.id) && isPlaced(f))
      .map(f => [f.id, f] as const),
  )
  const placed = [...placedFindings.keys()].reduce(reopenFinding, [...placedItems.keys()].reduce(reopenItem, ledger))
  const { questions, tasks, prs } = needsYouOrder(placed, lastCameAt({ shownSince, timesAway }))
  const numbers = questionNumbers(ledger, ledger.turn + 1)
  const handOffState = (last: LastAction, label: string): SettledState => ({
    is: 'settled',
    label,
    at: last.at,
    canUndo: canCancelHeld(deliveryOf(last), last.at, now, settleWindowMs),
    offersUndo: true,
    undoLabel: ROW_COPY.cancel,
    delivery: deliveryOf(last),
    closedAs: 'handled',
    ...(last.reply !== undefined ? { reply: last.reply } : {}),
  })
  const stateOf = (id: string, prAsk?: PrAsk): RowState => {
    const last = lastActions[id]
    const finding = last?.action === 'address' ? placed.findings.find(f => f.id === id) : undefined
    const pressedLabel = finding ? fixLabel(finding) : last?.text
    const isRowsOwn = !prAsk || (last !== undefined && isWholePrSend(last.action))
    if (last && pressedLabel !== undefined && isRowsOwn && isHeldHandoff(last)) return handOffState(last, pressedLabel)
    const closed = placedItems.get(id) ?? placedFindings.get(id)
    if (closed) {
      const at = closedAt(closed)
      const reply = replyAfter(closed)
      if (reply)
        return {
          is: 'settled',
          label: doneLabel(reply),
          at: reply.at,
          canUndo: false,
          offersUndo: true,
          undoLabel: ROW_COPY.cancel,
          delivery: deliveryOf(reply),
          closedAs: closedState(closed),
          ...(reply.reply !== undefined ? { reply: reply.reply } : {}),
        }
      if (isHeld(closed))
        return { is: 'held', label: heldLabel(closed, unconfirmedReply(closed), drafted.includes(id)), at }

      const send = pressedSend(closed)
      const state = closedRowState(closed, at, now, settleWindowMs, deliveryOf(send), isPressedAnswer(closed))

      return withSentAt(state, send)
    }

    if (finding && isFixSent(last, sent)) return withSentAt(handOffState(last, fixLabel(finding)), last)

    const isOut = prAsk ? isWorkOut(prPressesOf(id, prAsk)) : isHandedOff(last, turns)

    return isOut ? { is: 'handedOff' } : { is: 'open' }
  }
  const prPressesOf = (id: string, prAsk: PrAsk) => prAskPresses(id, prAsk, { lastActions, turns, now }, prViews)
  const sendingAnswers = sendingIds(sent)
  const rowOf = (
    row: Omit<
      RowView,
      | 'state'
      | 'openAgeAt'
      | 'feedback'
      | 'hasResponse'
      | 'actions'
      | 'optionDescriptions'
      | 'commandLine'
      | 'noteLine'
      | 'contextLine'
      | 'pointLines'
    >,
  ): RowView => {
    const prAsk = row.item?.prAsk
    const state = stateOf(row.id, prAsk)
    const last = lastThere(lastActions[row.id], row)
    const feedback = feedbackIn(row.id, state, last, notes[row.id], turns, now, row.item?.reportedAt)
    // A button must keep its width while its press is out, or the buttons after it can move to another line.
    const actions = actionsOf(
      row,
      prAsk
        ? prPressesOf(row.id, prAsk)
        : rowPresses(row.id, last, { turns, now }, { reportedAt: row.item?.reportedAt }),
      state,
      undoOut.includes(row.id),
      canScrollConversation,
    )

    const held = state.is === 'open' ? heldWorkOf(ledger.overview, row.id) : []
    const isSettledByLast = state.is === 'settled' && last?.at === state.at
    const lastWhileOpen = isSettledByLast ? null : feedbackOf(row.id, last, undefined, turns, now, row.item?.reportedAt)
    const openAgeAt = (isSettledByLast ? last?.priorAgeAt : undefined) ?? rowAgeAt(lastWhileOpen, row.at)

    return {
      ...row,
      state,
      openAgeAt: state.is === 'settled' ? openAgeAt : null,
      feedback,
      hasResponse: prAsk ? state.is === 'handedOff' : hasResponded(lastActions[row.id], row.item ?? row.finding),
      actions,
      optionDescriptions: optionDescriptionsOf(row.item, actions),
      commandLine: null,
      noteLine: holdsUpLineOf(held.map(s => s.name)),
      contextLine: state.is === 'open' ? (row.item?.context ?? row.item?.instructions ?? null) : null,
      pointLines: state.is === 'settled' ? null : pointLinesOf(row.item, lastActions[row.id], sendingAnswers),
      ...(prAsk && state.is !== 'settled' ? prAskLines(prAsk, prViews) : {}),
    }
  }
  const itemRow = (item: Item): RowView => {
    const n = numbers.get(item.id)

    return rowOf({
      id: item.id,
      type: item.prAsk ? 'pr' : item.kind,
      number: n ?? null,
      title: item.ask,
      at: item.at,
      detail: null,
      fileName: null,
      replyKind: item.kind === 'question' ? 'answer' : 'reply',
      item,
      finding: null,
      steps: stepsOf(item, sessionPrs, otherMachine),
      otherMachine,
    })
  }
  const questionRows = questions.map(itemRow)
  const taskRows = tasks.map(itemRow)
  const prRows = prs.map(itemRow)
  const counted = [...questionRows, ...taskRows, ...prRows].filter(isWaitingRow)
  const kinds = Object.keys(FINDING_GROUPS) as Finding['kind'][]
  const byGroup = (a: Finding, b: Finding) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind)
  const findingRows = [...placed.findings]
    .filter(f => !isFixSettled(f.id))
    .reverse()
    .sort(byGroup)
    .map(finding =>
      rowOf({
        id: finding.id,
        type: 'finding',
        number: null,
        title: finding.title,
        at: finding.at,
        detail: finding.detail,
        fileName: finding.path ? baseName(finding.path) : null,
        replyKind: 'reply',
        item: null,
        finding,
        steps: [],
        otherMachine,
      }),
    )
  return {
    needsYou: {
      count: counted.length,
      questions: questionRows,
      tasks: taskRows,
      prs: prRows,
      pressOutSince: placingFor.needsYou.pressOutSince,
    },
    findings: {
      count: findingRows.filter(isWaitingRow).length,
      pressOutSince: placingFor.findings.pressOutSince,
      rows: findingRows,
    },
    status,
    collapsed,
  }
}

/**
 * Why a held row closed, and that its draft is kept when it has words, or that the reply sent since was not confirmed,
 * with its words.
 */
function heldLabel(c: Pick<Closed, 'how' | 'outcome'>, unconfirmed: LastAction | null, isDrafted: boolean): string {
  if (unconfirmed) return pressLabel('unconfirmed', unconfirmed)
  const why =
    c.how === 'answered'
      ? `Answered: ${shortOutcome(c.outcome)}`
      : c.how === 'claude'
        ? capitalized(shortOutcome(c.outcome))
        : `Closed: ${shortOutcome(c.outcome)}`

  return isDrafted ? `${why} · ${ROW_COPY.draftKept}` : why
}

/**
 * The failed-update text under the tabs for the shown tab, or null. A failed ledger update is about rows, so it shows on
 * every tab but the PRs tab. On the Status tab, the page's own error shows in its place, and the page's stale line
 * shows when neither failed.
 */
export function footerError(
  tab: ShownTab,
  status: ItemStatus,
  page: Pick<StatusPage, 'sync' | 'syncText'> | null,
): string | null {
  if (tab === 'prs') return null
  if (tab !== 'overview') return status.error
  const isPageFailed = page?.sync.is === 'stale' && page.sync.why === 'failed'

  return isPageFailed ? page.syncText : (status.error ?? page?.syncText ?? null)
}

const NEXT_TRY = ' It tries again after the next reply.'

/**
 * The line for a failed ledger update. Every host retries after the agent's next reply: a pending exchange on its own,
 * otherwise by catching up. A Codex chat saved with no rollout path gets one from that reply's Stop hook, which saves
 * it before the update starts.
 */
const FAILED_UPDATE_TEXT = {
  failed: `The inbox couldn't update from the agent's last reply. Questions, tasks and findings from it may be missing.${NEXT_TRY}`,
  'failed-again': `The inbox couldn't update from the agent's recent replies, even on a retry. Questions, tasks and findings from them may be missing.${NEXT_TRY}`,
  unreadable: `The inbox couldn't read this conversation. Questions, tasks and findings from the agent's last reply may be missing.${NEXT_TRY}`,
} as const

export function perTurnStatus(sync: LedgerSync): ItemStatus {
  const why = sync.is === 'stale' || sync.is === 'unavailable' ? sync.why : null
  const isQuiet = why === null || why === 'read-failed' || why === 'retrying' || why === 'signed-out'
  const error = isQuiet ? null : FAILED_UPDATE_TEXT[why]

  return { error }
}
