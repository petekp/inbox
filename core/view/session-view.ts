import { isRowTabRunning } from './arrivals'
import { drawnPrs, openPrViews } from './pr-views'
import { isPrTabRunning, threadSentIn } from './pr-rows'
import { olderPrsText, sessionPrs } from '../domain/pr-fetch'
import { ownPrTest } from '../domain/session-repos'
import { prOrderView } from './pr-order'
import type { DrawnPr } from './pr-views'
import type { PrOrderView } from './pr-order'
import { prRefreshView } from './pr-refresh'
import type { PrRefreshView } from './pr-refresh'
import { prClearActions } from './pr-tab'
import type { PrAction } from './pr-press'
import { prNeedsYou } from '../domain/prs'
import { asksOnOfferRow } from '../domain/milestone-offer'
import { sendingIds } from '../domain/point-sends'
import { isPrRowId, isReplyAction } from '../domain/presses'
import { feedbackOf, prTabHoldSince } from './feedback'
import { MARK_LEGEND } from './help'
import { earliestOf, NO_HOLDS } from './timing'
import { inboxView, perTurnStatus } from './view'
import { NO_SYNC_INPUTS, viewSync } from './sync-state'
import type { GhSync, SyncInputs, ViewSync } from './sync-state'
import { isRowTab } from './tabs'
import { drawnVersions, type DrawnVersions } from './press-preconditions'
import { allRows, type RowView } from './rows'
import { GOAL_KEYS_ID } from './status-keys'
import { collapsedRows } from './collapse'
import { statusPage } from './status-page'
import { stepsPage } from './steps-left'
import type { StepsPage } from './steps-left'
import { hasRunningStep } from './steps-rows'
import type { StepsTeam } from './steps-team'
import { linkTargetsOf } from './link-targets'
import type { InboxView, ViewInput } from './view'
import type { StatusPage } from './status-page'
import type { Holds } from './timing'
import type { OtherMachine } from '../domain/other-machine'
import type { ShownTab } from './tabs'
import type { LastAction, RowNote, Session, Turns } from '../../types'
import { withDrawableText } from '../domain/text'

export const PRESS_TIMEOUT_MS = 60_000

type PrTab = {
  drawn: DrawnPr[]
  branchRef: string | null
  /** How many open PRs wait on the person. */
  count: number
  /** Names the linked PRs too old for the tab to show, or null. */
  olderText: string | null
  /** The agent's order of the PRs, drawn above them, or null while it ranks no block the tab draws. `prOrderView`. */
  order: PrOrderView | null
  /** Whether gh could read the PRs at the last fetch: missing, signed out, or the fetch read none of them. */
  gh: GhSync
  /** The line at the top of the tab while a PR could not be read, with Refresh PRs, or null. `prRefreshView`. */
  refresh: PrRefreshView | null
  /** Clear merged and closed, drawn under the refresh line and above the order, or none. `prClearActions`. */
  clear: PrAction[]
  /** When the oldest press still under way on a PR row began, or null. A settled PR block that was in place then waits for it. */
  pressOutSince: number | null
}

export type SessionView = InboxView & {
  /** Each row's last press, by row id, which a look reads for its PR rows and blocks. */
  lastActions: Record<string, LastAction>
  sendingReplies?: string[]
  /**
   * The open questions that a button of the row that offers the next milestone stands for. No look draws them as rows
   * beside it. A page of several sessions lists them on their own.
   */
  stepAskRows?: RowView[]
  /** The delivery ids of the messages under way that carry answers to a question's points. */
  sendingAnswers?: string[]
  /** The turn counts each row's feedback reads, as "Explaining…" until the reply to its press. */
  turns: Turns
  prs: PrTab
  statusPage: StatusPage
  /** The Status tab's page: what is left of the goal, whom each step waits on, and what needs the person. */
  steps: StepsPage
  /** Whether each source the view draws is current. Each PR's is in `sync.prs` by ref. */
  sync: ViewSync
  /** The rows and PR heads as drawn, which a press from this view carries for the host to check. */
  drawnVersions: DrawnVersions
}

/** Drops a Local result pending for `PRESS_TIMEOUT_MS`, whose press will not finish, at the time `readWakeAt` gives. */
function withoutStaleResult(last: LastAction, now: number): LastAction {
  if (last.result?.state !== 'pending' || now - last.result.at < PRESS_TIMEOUT_MS) return last
  const { result: _result, ...rest } = last

  return rest
}

function withoutStalePending(lastActions: Record<string, LastAction>, now: number): Record<string, LastAction> {
  return Object.fromEntries(Object.entries(lastActions).map(([id, last]) => [id, withoutStaleResult(last, now)]))
}

/**
 * The keys of a view whose values stay as stored: ids, the collapsed rows' ids, presses, the versions a press is checked against, and the item,
 * finding and answer text a look matches a press with. A host matches each press against the stored ledger.
 */
const STORED_KEYS: ReadonlySet<string> = new Set([
  'id',
  'collapsed',
  'press',
  'drawnVersions',
  'sendingReplies',
  'sendingAnswers',
  'item',
  'finding',
  'option',
])

/** A view whose text can still hold terminal controls, which `drawableView` takes out before a look draws it. */
export type UndrawableView = { readonly undrawable: SessionView }

/**
 * What every look draws for session `s`, with every other text in it drawable, as `drawableText` says. `otherMachine`
 * is the Herdr machine the session runs on, when a look on another computer shows it. `versionsOf` is the session a host
 * checks a press against, which each row's version is hashed from.
 */
export function sessionView(...session: Parameters<typeof undrawableView>): SessionView {
  return drawableView(undrawableView(...session))
}

export function drawableView({ undrawable }: UndrawableView): SessionView {
  return withDrawableText(undrawable, key => STORED_KEYS.has(key))
}

/** The Status of coordinator `s`, whose `view` every look draws, with what the sessions in `team` hold. `heldRows` is as `stepsPage` takes it. */
export function coordinatorSteps(
  view: SessionView,
  given: Session,
  now: number,
  team: StepsTeam,
  heldRows: readonly string[],
): StepsPage {
  const s = withoutAsksOnButtons(given)
  const page = stepsPage(s, now, linkTargetsOf(s, view, now), view.sync, team, heldRows)

  return withDrawableText(page, key => STORED_KEYS.has(key))
}

/** `s` as a look draws it: without the questions a button of the offer's row stands for. */
function withoutAsksOnButtons(s: Session): Session {
  const ids = asksOnOfferRow(s.ledger).map(i => i.id)

  return ids.length === 0
    ? s
    : { ...s, ledger: { ...s.ledger, items: s.ledger.items.filter(i => !ids.includes(i.id)) } }
}

/** The first part of `sessionView`, for a host that has too little time in one call to do it all. */
export function undrawableView(
  given: Session,
  now: number,
  settleWindowMs: number,
  holds: Holds = NO_HOLDS,
  notes: Record<string, RowNote> = {},
  canScrollConversation = false,
  inputs: SyncInputs = NO_SYNC_INPUTS,
  otherMachine: OtherMachine | null = null,
  versionsOf: Session = given,
): UndrawableView {
  const s = withoutAsksOnButtons(given)
  const l = s.ledger
  const lastActions = withoutStalePending(s.lastActions, now)
  const sync = viewSync(s, now, inputs)
  const collapsed = collapsedRows(s)

  const linked = sessionPrs(s)
  const drawing: ViewInput = {
    ledger: l,
    lastActions,
    sent: s.sent,
    notes,
    turns: s.presence,
    sessionPrs: linked,
    settleWindowMs,
    status: perTurnStatus(sync.ledger),
    now,
    ...holds,
    lastTypedMessageAt: s.presence.lastTypedMessageAt,
    collapsed,
    canScrollConversation,
    otherMachine,
  }
  const inbox = inboxView(drawing)
  const stepAsks = s === given ? [] : asksOnOfferRow(given.ledger).map(i => i.id)
  const stepAskRows =
    stepAsks.length > 0
      ? allRows(inboxView({ ...drawing, ledger: given.ledger })).filter(row => stepAsks.includes(row.id))
      : []

  const prs = prTabOf(s, lastActions, now, holds, settleWindowMs, sync.gh)
  const sendingReplies = s.sent.flatMap(send => {
    const last = send.row ? lastActions[send.row] : undefined
    const isSending =
      send.phase === 'attempting' &&
      last !== undefined &&
      isReplyAction(last.action) &&
      last.delivery?.state === 'unconfirmed' &&
      last.delivery.id === send.deliveryId
    return isSending && send.row ? [send.row] : []
  })
  const underWay = sendingIds(s.sent)
  const sendingAnswers = Object.values(lastActions).some(last => last.points || last.earlierSends) ? underWay : []
  const linkTargets = linkTargetsOf(s, { prs, findings: inbox.findings, lastActions, sync, turns: s.presence }, now)
  const steps = stepsPage(s, now, linkTargets, sync, null, Object.keys(holds.replies))
  const choiceIds = steps.note?.decided.map(d => d.id) ?? []
  const rowIds = [...allRows(inbox).map(r => r.id), ...stepAsks, GOAL_KEYS_ID, ...choiceIds, 'session']
  const undrawable: SessionView = {
    ...(sendingReplies.length > 0 && { sendingReplies }),
    ...(sendingAnswers.length > 0 && { sendingAnswers }),
    ...inbox,
    ...(stepAskRows.length > 0 && { stepAskRows }),
    lastActions,
    turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied },
    prs,
    statusPage: statusPage(s, now, sync.turn, linkTargets),
    steps,
    sync,
    drawnVersions: drawnVersions(
      versionsOf,
      rowIds,
      prs.drawn.map(d => d.pr),
    ),
  }

  return { undrawable }
}

/**
 * Whether a text look draws a running mark on `shown`, so the terminal and omp keep their frame timer going. Help always
 * does, since the legend's first mark runs. A row tab does while an update checks the asks, which an empty tab marks.
 */
export function showsRunningMark(v: SessionView, shown: ShownTab, isHelpShown: boolean, now: number): boolean {
  if (isHelpShown) return MARK_LEGEND.some(m => m.isRunning)
  if (!isRowTab(shown)) return hasRunningStep(v.steps)
  if (shown === 'prs') return isPrTabRunning(openPrViews(v.prs.drawn), v.lastActions, now)

  return isRowTabRunning(v, shown) || v.sync.ledger.is === 'checking'
}

function prTabOf(
  s: Session,
  lastActions: Record<string, LastAction>,
  now: number,
  { shownSince, timesAway, listInput, undoShown, undoOut }: Holds,
  settleWindowMs: number,
  gh: GhSync,
): PrTab {
  const pressOutSince = earliestOf(
    Object.entries(lastActions).map(([id, last]) =>
      isPrRowId(id) ? prTabHoldSince(feedbackOf(id, last, undefined, s.presence, now)) : null,
    ),
  )
  const placing = {
    shownSince,
    timesAway,
    lastTypedMessageAt: s.presence.lastTypedMessageAt,
    listInput,
    now,
    settleWindowMs,
    undoShown,
    undoOut,
    pressOutSince,
  }
  const drawn = drawnPrs(s.prViews, s.ledger, lastActions, placing, ownPrTest(s))
  const isSent = threadSentIn(lastActions)

  return {
    drawn,
    branchRef: s.prViews.branchRef,
    count: drawn.filter(d => d.state.is === 'open' && prNeedsYou(d.pr, isSent)).length,
    olderText: olderPrsText(s.prViews, s.ledger),
    order: prOrderView(
      s.ledger.prOrder,
      drawn,
      { lastActions, turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied }, now },
      shownSince,
    ),
    gh,
    refresh: prRefreshView(
      { ...s.prViews, isGhMissing: s.prViews.isGhMissing === true },
      s.ledger,
      { lastActions, turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied }, now },
      shownSince,
    ),
    clear: prClearActions(s.prViews, s.ledger),
    pressOutSince,
  }
}

/** Row or PR line `id`'s last action in `view` as a key, which changes whenever the host records a press on it. */
export const lastActionKey = (view: Pick<SessionView, 'lastActions'> | null, id: string): string =>
  JSON.stringify(view?.lastActions[id] ?? null)
