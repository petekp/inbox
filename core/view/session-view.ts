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
import { sendingIds } from '../domain/point-sends'
import { withoutResults } from '../domain/kept-presses'
import { isPrRowId, isReplyAction } from '../domain/presses'
import { feedbackOf, prTabHoldSince } from './feedback'
import { MARK_LEGEND } from './help'
import { earliestOf, NO_HOLDS } from './timing'
import { inboxView, perTurnStatus } from './view'
import { NO_SYNC_INPUTS, viewSync } from './sync-state'
import type { GhSync, SyncInputs, ViewSync } from './sync-state'
import { isRowTab } from './tabs'
import { askedPrs } from './needs-you'
import { drawnVersions, type DrawnVersions } from './press-preconditions'
import { allRows } from './rows'
import { GOAL_KEYS_ID } from './status-keys'
import { collapsedRows } from './collapse'
import { statusPage } from './status-page'
import { stepsPage } from './steps-left'
import type { StepsHolds, StepsPage } from './steps-left'
import { hasRunningStep } from './steps-rows'
import type { StepsTeam } from './steps-team'
import { goalResultView } from './goal-result-view'
import { GOAL_RESULT_ID } from '../domain/goal-result'
import { linkTargetsOf } from './link-targets'
import type { InboxView } from './view'
import type { StatusPage } from './status-page'
import type { Holds } from './timing'
import type { OtherMachine } from '../domain/other-machine'
import type { ShownTab } from './tabs'
import type { LastAction, LocalResult, RowNote, Session, Turns } from '../../types'
import { withDrawableText } from '../domain/text'

export const PRESS_TIMEOUT_MS = 60_000

type PrTab = {
  drawn: DrawnPr[]
  branchRef: string | null
  /** How many open PRs wait on the person with no row in Asks. */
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

/** Drops each Local result pending for `PRESS_TIMEOUT_MS`, whose press will not finish, at the time `readWakeAt` gives. */
function withoutStalePending(lastActions: Record<string, LastAction>, now: number): Record<string, LastAction> {
  const isStale = ({ state, at }: LocalResult) => state === 'pending' && now - at >= PRESS_TIMEOUT_MS

  return Object.fromEntries(Object.entries(lastActions).map(([id, last]) => [id, withoutResults(last, isStale)]))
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
  'effects',
  'picture',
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

/** The Status of coordinator `s`, whose `view` every look draws, with what the sessions in `team` hold. `holds` is as `stepsPage` takes it. */
export function coordinatorSteps(
  view: SessionView,
  s: Session,
  now: number,
  team: StepsTeam,
  holds: StepsHolds,
): StepsPage {
  const page = stepsPage(s, now, linkTargetsOf(s, view, now), view.sync, team, holds)

  return withDrawableText(page, key => STORED_KEYS.has(key))
}

/** The first part of `sessionView`, for a host that has too little time in one call to do it all. */
export function undrawableView(
  s: Session,
  now: number,
  settleWindowMs: number,
  holds: Holds = NO_HOLDS,
  notes: Record<string, RowNote> = {},
  canScrollConversation = false,
  inputs: SyncInputs = NO_SYNC_INPUTS,
  otherMachine: OtherMachine | null = null,
  versionsOf: Session = s,
): UndrawableView {
  const l = s.ledger
  const lastActions = withoutStalePending(s.lastActions, now)
  const sync = viewSync(s, now, inputs)
  const collapsed = collapsedRows(s)

  const linked = sessionPrs(s)
  const inbox = inboxView({
    ledger: l,
    lastActions,
    sent: s.sent,
    notes,
    turns: s.presence,
    sessionPrs: linked,
    prViews: s.prViews.views,
    settleWindowMs,
    status: perTurnStatus(sync.ledger),
    now,
    ...holds,
    lastTypedMessageAt: s.presence.lastTypedMessageAt,
    collapsed,
    canScrollConversation,
    otherMachine,
  })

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
  const steps = stepsPage(s, now, linkTargets, sync, null, holds)
  const choiceIds = steps.decided?.choices.map(c => c.id) ?? []
  const page = statusPage(s, now, sync.turn, linkTargets)
  const result = goalResultView(l.overview, lastActions[GOAL_RESULT_ID], s.presence, now, otherMachine)
  const rowIds = [
    ...allRows(inbox).map(r => r.id),
    GOAL_KEYS_ID,
    ...(result ? [GOAL_RESULT_ID] : []),
    ...choiceIds,
    'session',
  ]
  const undrawable: SessionView = {
    ...(sendingReplies.length > 0 && { sendingReplies }),
    ...(sendingAnswers.length > 0 && { sendingAnswers }),
    ...inbox,
    lastActions,
    turns: { turnsStarted: s.presence.turnsStarted, turnsApplied: s.presence.turnsApplied },
    prs,
    statusPage: { ...page, goal: page.goal && { ...page.goal, result } },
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
  const asked = askedPrs(s.ledger)

  return {
    drawn,
    branchRef: s.prViews.branchRef,
    count: drawn.filter(d => d.state.is === 'open' && prNeedsYou(d.pr, isSent) && !asked.has(d.pr.ref)).length,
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
