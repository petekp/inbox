import {
  cancelledCommand,
  hasCommandRows,
  recoverStrandedCommands,
  remoteCommandState,
  undoneCommand,
} from './remote-command-state'
import { isPrPress, isPrReadFirstPress, isPrStaleReadPress, pressRowId } from '../view/pr-press'
import { isViewBeforeReply } from '../view/row-presses'
import type { PrPress } from '../view/pr-press'
import { withMessageNotConfirmed, withMessageNotSent } from './message-moves'
import { withDeliveryId, withUnconfirmed } from '../view/press-reducer'
import type { Effect } from '../view/press-reducer'
import { isRunByLook, NOT_RUN_BY_LOOK, runLocalEffects, runSends, withRan } from './press-effects'
import { opensTrackedPr, rerunRun } from './host-prs'
import { refreshProblem } from '../view/pr-refresh'
import type { EffectHost } from './press-effects'
import { isHeldSend, withLasts } from '../view/pressed'
import {
  isReleasing,
  releaseHeldSendEarly,
  releaseHeldSends,
  sendDueForPress,
  wakeForDone,
  type WakeHost,
} from './held-sends'
import { isChoiceId } from '../domain/choices'
import type { RowPress } from '../domain/presses'
import {
  attemptRunner,
  recordDelivery,
  isRepeatWhileOut,
  pressOn,
  recoverStrandedAttempts,
  withHolds,
} from './session-presses'
import type { Pressed, SendOutcome } from './session-presses'
import type { Holds } from '../view/timing'
import type { Precondition } from '../domain/preconditions'
import { lateCancel, pressRefusal } from '../view/press-preconditions'
import type { LastAction, RowNote, Session } from '../../types'
import type { HeldWaits } from './held-waits'
import type { SessionHost } from './session-host'
import type { PressFile } from '../remote/herdr-press-file'
import { checkPrFirst, isPlanRunByLook, withoutCheck } from './host-press-checks'
import { personPressed } from './session-presence'
import { withServerStarted } from './result-server'

/**
 * Runs what waited for the settle window to pass: the messages held for Cancel, then the Done message.
 * `current` is the session when the host has just read it.
 */
export async function wakeAfterSettle<S extends Session>(host: WakeHost<S>, current?: S): Promise<void> {
  const saved = await recoverStrandedAttempts(host, current ?? (await host.read()))
  const recovered = hasCommandRows(saved) ? await recoverStrandedCommands(host, saved) : saved
  const released = await releaseHeldSends(host, recovered)
  await wakeForDone(host, released)
}

export type PressOutcome = {
  /** The text of a copy the host could not run, for the look to show for copying by hand. */
  copy: { text: string; name: string } | null
  error: string | null
  note: RowNote['note'] | null
  /** The delivery may or may not have reached the agent. */
  isUnconfirmed: boolean
  /** The message was refused, and the pressed row still reads that failure, since no later press replaced it. */
  isRowFailed: boolean
  /** The press closed a row with Done or held its message for Cancel. Call `wakeAfterSettle` once the settle window has passed. */
  wakesAfterSettle: boolean
}

export type PressHost<S extends Session> = HeldWaits<S> &
  Pick<
    SessionHost<S>,
    | 'now'
    | 'read'
    | 'readDurable'
    | 'commands'
    | 'update'
    | 'deliver'
    | 'prepare'
    | 'perform'
    | 'refreshPrs'
    | 'refreshPrsIfDue'
    | 'checkDelegatesIfDue'
    | 'fetchPrsInBackground'
    | 'gh'
    | 'glab'
    | 'newId'
    | 'isDeliveryHeldUntilRun'
    | 'answerMessage'
    | 'comparePage'
    | 'compareInBackground'
    | 'settleWindowMs'
    | 'supportsResume'
  >

/** A press that is saved, with what it still runs. */
export type StartedPress = {
  /** The effects the press runs. Null when it was stale or could not be saved, so it runs nothing. */
  effects: Effect[] | null
  /** Why a press sent nothing when it could not read its PR first. Its row's result says so, and `finish` may not. */
  unread?: string
  /** The delivery id of the message `finish` sends, or later sends once its Cancel runs out, when the press sends one. */
  deliveryId?: string
  /** The time the press was saved at, which its row's last press carries. */
  pressedAt?: number
  /**
   * Delivers the press's message, outside the session's lock, then runs its opens and copies. An Undo then starts
   * sending the held messages and Done notices it left due, so a host whose agent takes a message only with a press
   * can back them with the Undo press, and waits for them as `sendDueForPress` says. A release that fails leaves the
   * Undo done, and the next wake tries again.
   */
  finish(): Promise<PressOutcome>
}

/**
 * The rows whose message `applied` takes away: those it drops or gives another one. An open or a copy keeps it. A
 * Dismiss takes the held message back with its row, and its Undo brings both back.
 */
function replacedRows(applied: Pressed | { stale: true }, before: Record<string, LastAction>): string[] {
  if ('stale' in applied) return []
  const changed = Object.entries(applied.lasts).filter(
    ([id, last]) => last.kind !== 'mark' && last.delivery !== before[id]?.delivery,
  )

  return [...changed.map(([id]) => id), ...applied.drop]
}

/** A press refused before anything ran: it saved, sent and released nothing, and `why` is its row's error. */
const refusedPress = (why: string): StartedPress => ({
  effects: null,
  finish: async () => ({
    copy: null,
    error: why,
    note: null,
    isUnconfirmed: false,
    isRowFailed: false,
    wakesAfterSettle: false,
  }),
})

/**
 * Applies and saves a press. When it sends a message, the sent record is saved with it. A look can update its own
 * drawing before `finish` delivers, since a host's delivery can run the host's own handlers before it returns. `holds`
 * are the reply holds the look draws the rows with, so a press whose button draws as out sends nothing. A press whose
 * `when` no longer holds on the saved session saves and sends nothing, and its outcome's `error` says why. A Merge
 * that checks the PR's head reads the PR first. A press a look made at `pressedAt` is timed then, so the row the look
 * drew closed at the press keeps its close time and its Undo. `ranByLook` is how the opens and copies a look ran for
 * the press went, which its result then names. A press that does more than open or copy is refused with it.
 */
export async function startPress<S extends Session>(
  host: PressHost<S>,
  asked: RowPress | PrPress,
  isStale: boolean,
  holds: Holds,
  commandId?: string,
  when: readonly Precondition[] = [],
  pressedAt?: number,
  ranByLook?: PressFile['result'],
): Promise<StartedPress> {
  const early = isStale || when.length === 0 ? null : pressRefusal(await host.read(), asked, when, await host.now())
  if (early) return refusedPress(early)
  if (ranByLook && !isStale && !(await isPlanRunByLook(host, asked, holds))) return refusedPress(NOT_RUN_BY_LOOK)
  const { press: p, ran } = isStale
    ? { press: asked, ran: ranByLook }
    : await withServerStarted(host, { press: asked, ran: ranByLook })
  const rowId = pressRowId(p)
  const replacesRow = !isPrPress(p) && p.action !== 'undo'
  const localPressId = commandId ?? host.newId()
  let isUnconfirmed = false
  let isRowFailed = false
  let copy: PressOutcome['copy'] = null
  let error: string | null = null
  let note: PressOutcome['note'] = isStale ? 'stale' : null
  const pressed: {
    r?: Pressed
    at?: number
    deliveryId?: string
    undone?: { id: string; before: S }
    opensTrackedPr?: boolean
  } = {}
  const effectHost: EffectHost = {
    now: host.now,
    deliveryId: () => pressed.deliveryId ?? host.newId(),
    perform: async e => {
      if (e.kind === 'refresh-prs') {
        await host.refreshPrs()
        const after = await host.read()
        const isGhMissing = after.prViews.isGhMissing === true || (await host.gh.find()) === null
        return refreshProblem({ ...after.prViews, isGhMissing }, after.ledger)
      }
      if (e.kind === 'rerun') {
        const why = await rerunRun(host, e)
        await host.refreshPrs()
        return why
      }
      const why = await host.perform(await host.read(), e)
      if (e.kind === 'copy' && why !== null) copy = { text: e.text, name: e.name }

      return why
    },
    send: async (e, deliveryId) => {
      const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
      const before = await host.read().catch((err: unknown) => ({ unread: reasonOf(err) }))
      if ('unread' in before) {
        const notSent = { state: 'rejected' as const, reason: before.unread }
        await recordDelivery(host, deliveryId, notSent).catch(() => undefined)
        return notSent
      }
      const outcome: SendOutcome = await host
        .deliver(before, e.text, deliveryId)
        .catch((err: unknown) => ({ state: 'unconfirmed', reason: reasonOf(err) }))
      const unsaved = await recordDelivery(host, deliveryId, outcome).then(
        () => null,
        (err: unknown) => reasonOf(err),
      )
      if (unsaved !== null) {
        await host.update(s => withMessageNotConfirmed(s, deliveryId))

        return { state: 'unconfirmed' as const, reason: unsaved }
      }
      if (outcome.state === 'taken-back') return { state: 'rejected' as const, reason: outcome.reason }

      return outcome.state === 'accepted' ? { state: 'accepted' as const } : outcome
    },
    saveLasts: async f => (await host.update(s => ({ ...s, lastActions: f(s.lastActions) }))).lastActions,
    refused: async (deliveryId, reason) =>
      (await host.update(s => withMessageNotSent(s, deliveryId, reason))).lastActions,
  }
  const isOut = async () =>
    isRepeatWhileOut(withHolds(await host.read(), holds), p, await host.now(), {
      settleWindowMs: host.settleWindowMs,
      holds,
    })
  const isReadFirst = async () => {
    if (!isPrPress(p)) return false
    if (isPrReadFirstPress(p) || when.some(c => c.kind === 'pr-head-sha')) return true
    if (!isPrStaleReadPress(p)) return false
    const saved = await host.read()

    return isViewBeforeReply(saved.lastActions[rowId], saved.prViews.views[p.ref]?.fetchedAt)
  }
  const check =
    isPrPress(p) &&
    (isPrReadFirstPress(p) || isPrStaleReadPress(p)) &&
    !isStale &&
    (await isReadFirst()) &&
    !(await isOut())
      ? await checkPrFirst(host, p, rowId, localPressId, holds).catch((err: unknown) => {
          error = `Not sent: ${err instanceof Error ? err.message : String(err)}`
          return { unread: error }
        })
      : null
  const isUnread = check !== null && check !== 'stale' && 'unread' in check
  if (check === 'stale' || isUnread)
    return {
      effects: null,
      ...(isUnread ? { unread: check.unread } : {}),
      finish: async () => ({
        copy,
        error,
        note: check === 'stale' ? 'stale' : null,
        isUnconfirmed,
        isRowFailed,
        wakesAfterSettle: false,
      }),
    }
  const releaseFirst = Symbol('release held message')
  let waitingFor: { id: string; last: LastAction | undefined } | undefined
  const isWaitingSend = (last: LastAction | undefined) =>
    isHeldSend(last) || isReleasing(last, host.isDeliveryHeldUntilRun)
  const apply = async (saved: S): Promise<S> => {
    // A host may run the change again on a newer session, where the press can be stale.
    note = isStale ? 'stale' : null
    Object.assign(pressed, { r: undefined, at: undefined, deliveryId: undefined, undone: undefined })
    const s = withoutCheck(withHolds(saved, holds), check)
    if (note) return s
    const now = await host.now()
    error = pressRefusal(s, p, when, now)
    if (error) return s
    const last = s.lastActions[rowId]
    const waited = waitingFor && s.lastActions[waitingFor.id]
    const isSameCommand = waited?.commandId !== undefined && waited.commandId === waitingFor?.last?.commandId
    const isStillHeld = isHeldSend(waited) && (isSameCommand || waited?.at === waitingFor?.last?.at)
    if (isStillHeld) {
      note = 'stale'
      return s
    }
    const isSamePress = waited !== undefined && (isSameCommand || waited.at === waitingFor?.last?.at)
    if (isPrPress(p) && isSamePress && waited.delivery?.state === 'failed') {
      error = `Not sent: ${waited.delivery.reason}`
      return s
    }
    const at =
      typeof pressedAt === 'number' && Number.isFinite(pressedAt) && pressedAt > 0 ? Math.min(pressedAt, now) : now
    const here = personPressed(s, at, !isPrPress(p) && isChoiceId(rowId), holds.listInput ?? undefined)
    const r = pressOn(here, p, at, { settleWindowMs: host.settleWindowMs, holds }, host, localPressId)
    const isDoneByLook = 'stale' in r || isRunByLook(r, here)
    if (ran && !isDoneByLook) {
      error = NOT_RUN_BY_LOOK
      return s
    }
    const leavesHeld = isHeldSend(last) && isDoneByLook
    const replacedId = isPrPress(p)
      ? replacedRows(r, here.lastActions).find(id => isWaitingSend(here.lastActions[id]))
      : replacesRow && isWaitingSend(last) && !leavesHeld
        ? rowId
        : undefined
    if (replacedId !== undefined) {
      waitingFor = { id: replacedId, last: s.lastActions[replacedId] }
      throw releaseFirst
    }
    if ('stale' in r) {
      error = lateCancel(s, p)
      note = error ? null : 'stale'
      return s
    }
    const firstSend = r.effects.find(e => e.kind === 'send')
    const deliveryId = firstSend ? (commandId ? `${commandId}:send` : host.newId()) : undefined
    const lasts = withRan(r.lasts, rowId, ran?.parts)
    const pressLasts =
      firstSend && deliveryId ? withDeliveryId(lasts, Object.keys(lasts), at, firstSend.text, deliveryId) : lasts
    const withCommand = (id: string, last: LastAction): LastAction => {
      const isMadeByCommand = last.at === at
      const isHeldAgain = isHeldSend(last) && !isHeldSend(here.lastActions[id])

      return commandId && (isMadeByCommand || isHeldAgain) ? { ...last, commandId } : last
    }
    const undoneId = !isPrPress(p) && p.action === 'undo' ? undoneCommand(s, rowId) : undefined
    const next: S = {
      ...here,
      ledger:
        commandId && p.action === 'done'
          ? {
              ...r.ledger,
              closed: r.ledger.closed.map(c => (c.id === rowId && c.at === at ? { ...c, commandId } : c)),
            }
          : r.ledger,
      lastActions: withLasts(
        here.lastActions,
        Object.fromEntries(Object.entries(pressLasts).map(([id, last]) => [id, withCommand(id, last)])),
        r.drop,
      ),
      told: r.reopenedId ? { ...s.told, closed: s.told.closed.filter(id => id !== r.reopenedId) } : s.told,
    }
    Object.assign(pressed, {
      r,
      at,
      deliveryId,
      undone: undoneId && { id: undoneId, before: s },
      opensTrackedPr: opensTrackedPr(s, r.effects),
    })
    if (!firstSend || !deliveryId) return next

    return {
      ...next,
      lastActions: host.isDeliveryHeldUntilRun
        ? next.lastActions
        : withUnconfirmed(next.lastActions, firstSend.text, at, deliveryId),
      sent: [
        ...next.sent,
        {
          text: firstSend.text,
          press: firstSend.by,
          at: await host.now(),
          row: rowId,
          queuedId: null,
          pressedAt: at,
          deliveryId,
          phase: 'attempting',
          commandIds: commandId ? [commandId] : [],
          ...attemptRunner(host.commands),
        },
      ],
    }
  }
  for (;;) {
    try {
      await host.update(apply)
      break
    } catch (err) {
      if (err === releaseFirst && waitingFor) {
        await releaseHeldSendEarly(host, waitingFor.id)
        continue
      }
      pressed.r = undefined
      error = `Not sent: ${err instanceof Error ? err.message : String(err)}`
      break
    }
  }
  const r = pressed.r
  const at = pressed.at
  const undone = pressed.undone
  const opensPr = pressed.opensTrackedPr === true
  if (r && undone && host.commands)
    await host.commands
      .update(log => cancelledCommand(remoteCommandState(log, undone.before), undone.id))
      .catch(() => undefined)
  if (!r || at === undefined)
    return {
      effects: null,
      finish: async () => ({ copy, error, note, isUnconfirmed, isRowFailed, wakesAfterSettle: false }),
    }

  const isRowUndo = !isPrPress(p) && p.action === 'undo'

  return {
    effects: r.effects,
    ...(pressed.deliveryId === undefined ? {} : { deliveryId: pressed.deliveryId }),
    pressedAt: at,
    finish: async () => {
      try {
        const failed = await runSends(effectHost, r.effects, rowId, at)
        if (failed?.state === 'rejected') {
          error = `Not sent: ${failed.reason}`
          isRowFailed = failed.isRowFailed
        }
        if (failed?.state === 'unconfirmed') isUnconfirmed = true
      } catch {
        isUnconfirmed = true
      }
      await runLocalEffects(
        effectHost,
        r.effects,
        Object.keys(r.lasts),
        withRan(r.lasts, rowId, ran?.parts)[rowId]?.result,
      )
      if (opensPr) host.fetchPrsInBackground()

      const isDone = !isPrPress(p) && p.action === 'done'
      const isHeld = Object.values(r.lasts).some(isHeldSend)
      if (isRowUndo) await sendDueForPress(host).catch(() => undefined)

      return { copy, error, note, isUnconfirmed, isRowFailed, wakesAfterSettle: isDone || isHeld }
    },
  }
}

/** Applies a press and runs it: `startPress`, then its `finish`. */
export async function press<S extends Session>(
  host: PressHost<S>,
  p: RowPress | PrPress,
  isStale: boolean,
  holds: Holds,
  commandId?: string,
  when: readonly Precondition[] = [],
  pressedAt?: number,
): Promise<PressOutcome> {
  return (await startPress(host, p, isStale, holds, commandId, when, pressedAt)).finish()
}
