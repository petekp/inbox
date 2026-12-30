import { isResumeRequested, resumableStop, RESUME_TEXT } from '../view/banners'
import { settledCollapses } from '../view/collapse'
import { remoteHeldRows } from './remote-viewers'
import type { SessionHost } from './session-host'
import { appliedCommands, pendingCommandRows, saveDeliveryOutcome } from './remote-command-state'
import type { CarriedCommands, CommandRunner, CommandStore } from './remote-command-state'
import { savedChoices } from '../domain/choices'
import { withRepliesOnTheirWay } from '../domain/closed-answers'
import { linkDialogs } from '../domain/dialogs'
import type { AnswerDoc } from '../domain/earlier-answers'
import type { AskBelow } from '../domain/ask-match'
import { NO_RECORD_FILES } from '../domain/record-files'
import type { RecordFiles } from '../domain/record-files'
import { closedAt, pruneClosed } from '../domain/ledger-close'
import type { DelegateSession } from '../remote/hc-terminals'
import type { Host } from '../domain/model-text'
import { applyPrPress, withFinishedPrsSettled } from '../view/pr-tab'
import { isPrPress, lastPressOf, pressRowId } from '../view/pr-press'
import { keptPrViews } from '../view/pr-views'
import { sessionPrs } from '../domain/pr-fetch'
import { withBranchPrRepo, withOwnPrsNewest } from '../domain/session-repos'
import { withOrderStatuses } from '../view/pr-order'
import type { Applied, PrPress } from '../view/pr-press'
import { pressesOf } from '../domain/kept-presses'
import { isMessageOnItsWay } from '../domain/last-actions'
import { sendingIds } from '../domain/point-sends'
import { actionId } from '../domain/press-labels'
import { applyPress, sendsWithId, withRewrite } from '../view/press-reducer'
import { isGoalStartOffered } from '../view/pressed'
import {
  withMessageArrived,
  withMessageNotConfirmed,
  withMessageNotSent,
  withMessageQueued,
  withMessageWaiting,
  withQueueNotConfirmed,
} from './message-moves'
import { withOfferRows, withoutOfferRows } from '../domain/milestone-offer'
import { withMilestoneOfferSettled } from '../view/milestone-offer-settled'
import type { PressTexts } from '../domain/press-messages'
import type { RowPress } from '../domain/presses'
import { toolAnswer } from './tools'
import type { AgentTool } from './tools'
import type { ToolAnswer } from './tool-answer'
import { allRows } from '../view/rows'
import { isSendOnItsWay, isShownSince, pendingDeliveryAt } from '../view/timing'
import { repliedChoices } from '../view/choice-reply'
import { settledTyped } from '../view/typed-words'
import { rowPresses } from '../view/row-presses'
import type { Holds } from '../view/timing'
import type { Ledger, PrFetchFailure, PrViews, Session, ToolFields, ViewerLeases } from '../../types'
import { sessionView } from '../view/session-view'

export type Pressed = Exclude<Applied, { stale: true }>

/** What a look draws a session's rows with besides the session: how long Undo lasts, and what the look holds in place. */
type DrawnWith = { settleWindowMs: number; holds: Holds }

/**
 * A press of an action whose button the look draws as out, since its earlier press is still out. It changes nothing,
 * so a second press sends nothing.
 */
export function isRepeatWhileOut(s: Session, p: RowPress | PrPress, at: number, drawn: DrawnWith): boolean {
  const rowId = pressRowId(p)
  const view = sessionView(s, at, drawn.settleWindowMs, drawn.holds)
  const row = allRows(view).find(r => r.id === rowId)
  if (isPrPress(p)) {
    const fetchedAt = 'ref' in p ? s.prViews.views[p.ref]?.fetchedAt : undefined
    const presses = { lastActions: view.lastActions, turns: s.presence, now: at }

    return lastPressOf(presses, rowId, fetchedAt).out.includes(actionId(p))
  }
  if (row?.state.is === 'settled' || row?.state.is === 'held') return false
  if (isGoalStartOffered(s.ledger, p, at)) return false
  const read = { reportedAt: row?.item?.reportedAt }

  return rowPresses(rowId, view.lastActions[rowId], { turns: s.presence, now: at }, read).out.includes(actionId(p))
}

export function pressOn(
  s: Session,
  p: RowPress | PrPress,
  at: number,
  drawn: DrawnWith,
  texts: PressTexts,
  localPressId?: string,
): Pressed | { stale: true } {
  if (p.action === 'resume') {
    const canResume = resumableStop(s) !== null && !s.presence.isTurnRunning && !isResumeRequested(s)
    if (p.id !== 'session' || !canResume) return { stale: true }
    return {
      ledger: s.ledger,
      lasts: {
        session: {
          kind: 'handoff',
          action: 'resume',
          text: 'Resume',
          at,
          turnsStarted: s.presence.turnsStarted,
          delivery: { state: 'queued', message: RESUME_TEXT },
        },
      },
      drop: [],
      effects: [{ kind: 'send', text: RESUME_TEXT, by: null }],
    }
  }
  if (isRepeatWhileOut(s, p, at, drawn)) return { ledger: s.ledger, lasts: {}, drop: [], effects: [] }
  const ctx = { now: at, turnsStarted: s.presence.turnsStarted, localPressId }
  if (isPrPress(p)) {
    const pressed = applyPrPress(s.ledger, s.prViews, s.lastActions, p, ctx)
    return 'stale' in pressed ? pressed : { ...pressed, ledger: withOwnPrsNewest({ ...s, ledger: pressed.ledger }) }
  }
  const r = applyPress(s.ledger, s.lastActions[p.id], p, {
    ...ctx,
    holdMs: drawn.settleWindowMs,
    sending: sendingIds(s.sent),
    sessionPrs: sessionPrs(s),
    answerMessage: texts.answerMessage,
    comparePage: texts.comparePage,
    compareInBackground: texts.compareInBackground,
  })
  if ('stale' in r) return r

  return {
    ledger: r.ledger,
    lasts: r.last ? { [p.id]: r.last } : {},
    drop: r.dropLast ? [p.id] : [],
    effects: r.effects,
    ...(r.reopenedId ? { reopenedId: r.reopenedId } : {}),
  }
}

export type SendOutcome =
  /**
   * `entered` is the text the agent got, when another plugin changed the message on its way. `isInTurn` says the host
   * put the message into the running turn, so it has arrived and waits in no queue.
   */
  | { state: 'accepted'; queuedId: string | null; entered?: string; isInTurn?: boolean }
  | { state: 'rejected'; reason: string }
  /**
   * The person stopped the agent before it took the message, so an answer or a hand-off waits for the next message they
   * type. Any other press reads Not sent for `reason`.
   */
  | { state: 'taken-back'; reason: string }
  | { state: 'unconfirmed'; reason: string }

/**
 * Marks as uncertain the attempts in `sent` that a process that quit was making, since their sends ended without saying
 * whether their messages arrived. `isQuit` picks the attempts whose process quit, and without it every attempt counts.
 * Its press stops counting as on its way, and its message can still arrive. An attempt for a remote command stays, so
 * `recoverStrandedCommands` marks what it left as interrupted.
 */
export function withAttemptsUncertain<S extends Pick<Session, 'sent' | 'lastActions' | 'ledger' | 'told'>>(
  s: S,
  isQuit: (x: Session['sent'][number]) => boolean = () => true,
): S {
  return markInterrupted(s, x => !x.commandIds?.length && isQuit(x))
}

function markInterrupted<S extends Pick<Session, 'sent' | 'lastActions' | 'ledger' | 'told'>>(
  s: S,
  interrupted: (x: Session['sent'][number]) => boolean,
): S {
  const isCutOff = (x: Session['sent'][number]) => x.phase === 'attempting' && interrupted(x)
  if (!s.sent.some(isCutOff)) return s
  const cutOffIds = s.sent.flatMap(x => (isCutOff(x) && x.deliveryId !== null ? [x.deliveryId] : []))
  const sent = s.sent.map(x => (isCutOff(x) ? { ...x, phase: 'uncertain' as const } : x))

  return cutOffIds.reduce(withMessageNotConfirmed, { ...s, sent })
}

/**
 * Marks unconfirmed what a host's process left when it quit, for a host whose agent keeps its queue in that process: the
 * attempts it was making, and each message the agent had queued and not yet taken.
 */
export const withQueueLost = <S extends Pick<Session, 'sent' | 'lastActions' | 'ledger' | 'told'>>(s: S): S =>
  withQueueNotConfirmed(withAttemptsUncertain(s))

/** The process an attempt names as its sender, from the host's command log. Nothing for a host with none. */
export const attemptRunner = (commands: CommandStore | undefined): { runner?: CommandRunner } =>
  commands ? { runner: commands.runner } : {}

/**
 * Marks as uncertain each attempt whose sending process no longer runs, for a host whose processes name themselves. An
 * attempt that names no process was saved by a build from before attempts named theirs, so its process has quit.
 */
export async function recoverStrandedAttempts<S extends Session>(
  host: {
    commands?: CommandStore
    update(change: (s: S) => S | Promise<S>): Promise<S>
  },
  current: S,
): Promise<S> {
  const store = host.commands
  if (!store) return current
  const keyOf = (r: CommandRunner) => `${r.id}:${r.startedAt}`
  const runners = new Map<string, CommandRunner>()
  let hasUnnamed = false
  for (const x of current.sent) {
    if (x.phase !== 'attempting') continue
    if (x.runner) runners.set(keyOf(x.runner), x.runner)
    else hasUnnamed = true
  }
  const quit = new Set<string>()
  for (const [key, runner] of runners) if (!(await store.isRunning(runner))) quit.add(key)
  if (!quit.size && !hasUnnamed) return current
  const applied = current.sent.some(x => x.commandIds?.length)
    ? await appliedCommands(store, current)
    : new Set<string>()
  return host.update(s =>
    markInterrupted(s, x => {
      const senderQuit = !x.runner || quit.has(keyOf(x.runner))
      return senderQuit && (!x.commandIds?.length || x.commandIds.every(id => applied.has(id)))
    }),
  )
}

export async function recordDelivery<S extends Session>(
  host: Pick<SessionHost<S>, 'update' | 'commands'>,
  deliveryId: string,
  outcome: SendOutcome,
): Promise<void> {
  let carried: CarriedCommands = { ids: [], arrived: false }
  await host.update(session => {
    const result = completedAttempt(session, deliveryId, outcome)
    carried = result.carried
    return result.session
  })
  const refused = outcome.state === 'taken-back' ? { state: 'rejected', reason: outcome.reason } : outcome
  await saveDeliveryOutcome(host.commands, carried, deliveryId, refused)
}

function completedAttempt<S extends Session>(
  state: S,
  deliveryId: string,
  outcome: SendOutcome,
): { session: S; carried: CarriedCommands } {
  const index = state.sent.findIndex(s => s.deliveryId === deliveryId)
  const attempt = state.sent[index]
  if (!attempt) {
    const isRefused =
      (outcome.state === 'rejected' || outcome.state === 'taken-back') &&
      sendsWithId(state.lastActions, deliveryId).length > 0
    const session = isRefused ? withMessageNotSent(state, deliveryId, outcome.reason) : state

    return { session, carried: { ids: [], arrived: false } }
  }
  const ids = attempt.commandIds ?? []
  if (outcome.state === 'rejected') {
    const session = withMessageNotSent(state, deliveryId, outcome.reason)

    return { session, carried: { ids, arrived: false } }
  }
  if (outcome.state === 'taken-back') {
    const session = withMessageWaiting(state, deliveryId, outcome.reason)
    const isWaiting = (id: string) =>
      Object.values(session.lastActions).some(a => a.commandId === id && a.delivery?.state === 'held')

    return { session, carried: { ids: ids.filter(id => !isWaiting(id)), arrived: false } }
  }
  const withRecord = (change: Partial<Session['sent'][number]>): S => ({
    ...state,
    sent: state.sent.map(s => (s.deliveryId === deliveryId ? { ...s, ...change } : s)),
  })
  if (outcome.state === 'unconfirmed') {
    const session = withMessageNotConfirmed(withRecord({ phase: 'uncertain', queuedId: null }), deliveryId)

    return { session, carried: { ids, arrived: false } }
  }
  const text = outcome.entered ?? attempt.text
  const accepted = withRecord({ text, phase: 'accepted', queuedId: outcome.queuedId })
  const lastActions =
    text === attempt.text
      ? state.lastActions
      : sendsWithId(state.lastActions, deliveryId).reduce(
          (actions, { row, at }) => withRewrite(actions, [row], at, attempt.text, text, deliveryId),
          state.lastActions,
        )
  const arrived = outcome.isInTurn === true
  const renamed = { ...accepted, lastActions }
  const session = arrived ? withMessageArrived(renamed, deliveryId) : withMessageQueued(renamed, deliveryId, text)

  return { session, carried: { ids, arrived } }
}

/**
 * Applies a call of one of `agentTools` from the agent to the ledger. `result` is the tool's answer, and `personLine` the
 * line the person sees under the call, as `core/runtime/tool-answer.ts:ToolAnswer` says. `fields` are the input fields of the tools
 * the agent has, as its host knows them. `delegate` names a verified delegate, or is null when
 * the host cannot verify its parent. `earlier` are the earlier answers the
 * `record` answer lists, from `core/runtime/history-store.ts:recordMatches`. `below` are the open asks of the sessions
 * under this one, from `core/remote/asks-below.ts:asksBelowReader`. `files` are what the host
 * found on this computer for a `record` call.
 */
export function recorded<S extends Session>(
  host: Host,
  s: S,
  tool: AgentTool,
  args: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  delegate: DelegateSession | null,
  earlier: readonly AnswerDoc[] = [],
  below: readonly AskBelow[] = [],
  files: RecordFiles = NO_RECORD_FILES,
): { state: S } & Omit<ToolAnswer, 'ledger'> {
  const presses = { lastActions: s.lastActions, sent: s.sent, turnStartedAt: s.presence.turnStartedAt }
  const read = withoutOfferRows(s.ledger)
  const r = toolAnswer(host, read, s.prViews, tool, args, now, presses, fields, delegate, earlier, below, files)
  const changed = withOfferRows(r.ledger, s.ledger)
  const ledger = withRepliesOnTheirWay(s, withOrderStatuses(changed, s.prViews.views))
  const isOpen = (id: string) => ledger.items.some(i => i.id === id)
  const told = { ...s.told, closed: s.told.closed.filter(id => !isOpen(id)) }
  const state = linkDialogs({ ...s, ledger, told }, now)
  const answered = ledger.items.find(i => !state.ledger.items.some(o => o.id === i.id))
  if (!answered) return { state, result: r.result, personLine: r.personLine }
  const outcome = state.ledger.closed.findLast(c => c.id === answered.id)?.outcome ?? ''

  return {
    state,
    result: `Not shown as open: the user already answered this in your dialog (${outcome}), so it closed with that answer.`,
    personLine: `Closed: ${answered.ask}`,
  }
}

/** `s` with the rows a look holds in place and the start of its showing, which `pruned` keeps the records of. */
export function withHolds<S extends Session>(s: S, holds: Holds): S {
  const heldRows = Object.keys(holds.replies)
  const unchanged =
    s.shownSince === holds.shownSince &&
    heldRows.length === s.heldRows.length &&
    heldRows.every((id, i) => id === s.heldRows[i])

  return unchanged ? s : { ...s, heldRows, shownSince: holds.shownSince }
}

/**
 * The rows whose closed records a save keeps. A look still draws some of them in place: the rows `heldRows` names or a
 * saved draft is for, the rows closed or pressed since `shownSince`, and the rows the live viewer leases in `viewers`
 * hold. The others are rows whose message is still on its way, and rows closed with Done that no message or inbox note
 * has told the agent about.
 */
export function rowsInPlace(
  s: Session,
  now = Date.now(),
  viewers: Parameters<typeof remoteHeldRows>[0] = {},
): Set<string> {
  const rows = new Set([
    ...s.heldRows,
    ...Object.keys(s.typed?.drafts ?? {}),
    ...remoteHeldRows(viewers, s, now),
    ...pendingCommandRows(s),
  ])
  for (const [id, last] of Object.entries(s.lastActions)) {
    const isSending = pressesOf(last).some(
      press => isSendOnItsWay(pendingDeliveryAt(press, now)) || isMessageOnItsWay(press, s),
    )
    if (isSending || isShownSince(last.at, s.shownSince)) rows.add(id)
  }
  const told = new Set(s.told.closed)
  for (const c of s.ledger.closed) if (c.how === 'done' && !c.isSentToAgent && !told.has(c.id)) rows.add(c.id)
  if (s.shownSince !== null) {
    for (const records of [s.ledger.closed, s.ledger.closedFindings])
      for (const closed of records) if (isShownSince(closedAt(closed), s.shownSince)) rows.add(closed.id)
  }

  return rows
}

/** `ledger` with the choices `savedChoices` keeps for the replies `replied` names. */
function withSavedChoices(ledger: Ledger, replied: ReadonlySet<string>): Ledger {
  const o = ledger.overview
  const decided = o?.decided ?? []
  const kept = savedChoices(decided, replied)

  return o === null || kept.length === decided.length ? ledger : { ...ledger, overview: { ...o, decided: kept } }
}

/**
 * `s` as every write saves it. Each closed list is cut to its newest records, and keeps the records of `rowsInPlace`
 * for the session's live `viewers`. A PR's view goes once `isViewKept` no longer keeps it, and the collapses settle as
 * `settledCollapses` says. A choice the agent no longer makes goes as `savedChoices` says. The row
 * that offers the next milestone shows as `withMilestoneOfferSettled` says.
 */
export function pruned<S extends Session>(s: S, now = Date.now(), viewers: ViewerLeases = {}): S {
  const inPlace = rowsInPlace(s, now, viewers)
  const replied = repliedChoices(s.lastActions, now, inPlace)

  const kept = {
    ...s,
    ledger: withSavedChoices(pruneClosed(s.ledger, inPlace), replied),
    prViews: keptPrViews(s, now),
    typed: settledTyped(s.typed, s.lastActions),
  }

  return settledCollapses(withMilestoneOfferSettled(kept))
}

/** Unlinks each ref of `noPrs`: one GitHub says is no PR, as a reply's "PR #12" for an issue's number is, or one the inbox does not read. */
export function withoutNoPrs<S extends Session>(s: S, noPrs: string[]): S {
  if (!s.ledger.prs.some(ref => noPrs.includes(ref))) return s

  return { ...s, ledger: { ...s.ledger, prs: s.ledger.prs.filter(ref => !noPrs.includes(ref)) } }
}

/**
 * Merges fetched PRs into the session, and records the status of each ranked PR the order has none for. The write that
 * saves it drops, through `pruned`, each view no look draws. `isGhSignedOut` is null when no gh run answered, and the
 * saved one stands, and so with `glab.isSignedOut` for glab. With no `glab`, the saved glab state stands. `isFetching` stays as the mod set it, since the mod clears it only once it has noted when the fetch
 * ended, and its poll counts from then.
 */
export function withFetchedPrs<S extends Session>(
  s: S,
  fetched: PrViews['views'],
  branchRef: string | null,
  isGhSignedOut: boolean | null,
  now: number,
  failure: PrFetchFailure | null = null,
  unread: Record<string, string> = {},
  glab: { isSignedOut: boolean | null; isMissing: boolean } | null = null,
): S {
  const isSignedOut = isGhSignedOut ?? s.prViews.isGhSignedOut === true
  const isGlabSignedOut = glab?.isSignedOut ?? s.prViews.isGlabSignedOut === true
  const isGlabMissing = glab ? glab.isMissing : s.prViews.isGlabMissing === true
  const views = { ...s.prViews.views, ...fetched }
  const { ledger, lastActions } = withFinishedPrsSettled(s, fetched, branchRef, {
    now,
    turnsStarted: s.presence.turnsStarted,
  })
  const stillUnread = Object.fromEntries(Object.entries(unread).filter(([ref]) => !(ref in views)))

  return {
    ...s,
    lastActions,
    ledger: withBranchPrRepo(withOrderStatuses(ledger, views), s.place, branchRef),
    prViews: {
      views,
      branchRef,
      isFetching: s.prViews.isFetching,
      ...(isSignedOut ? { isGhSignedOut: true } : {}),
      ...(isGlabSignedOut ? { isGlabSignedOut: true } : {}),
      ...(isGlabMissing ? { isGlabMissing: true } : {}),
      ...(failure ? { failure } : {}),
      ...(Object.keys(stillUnread).length > 0 ? { unread: stillUnread } : {}),
    },
  }
}
