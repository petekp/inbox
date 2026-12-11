import { dialogActivity, dialogQuestions } from '../../core/domain/catch-up-text'
import { childrenCutOff, childStarted, childWorked, delegatesRan } from '../../core/domain/children'
import { noteAnsweredDialog, noteDialog } from '../../core/domain/dialogs'
import type { ScreenTab } from '../../core/domain/inbox-text'
import { childEnded } from '../../core/domain/status-children'
import { withApiError } from '../../core/domain/stops'
import { clip } from '../../core/domain/text'
import { claimedStatusRefresh, isUnseen, needsUpdate, statusChanged } from '../../core/runtime/session-status'
import {
  cutOffTurn,
  endTurn,
  messageTyped,
  noteActivity,
  noteCommandOutput,
  notePrompt,
  startContext,
  startTurn,
  turnEnded,
  turnStarted,
} from '../../core/runtime/session-turns'
import type { SentBy } from '../../core/runtime/session-turns'
import { refuseDoneNotification, reopenOnFailure, withFailure } from '../../core/view/press-reducer'
import type { Stop } from '../../types'
import type { TurnEvent } from './hook-events'
import type { AgyState } from './state'
import { SIGN_IN_SETTLE_MS, STOP_GRACE_MS, turnEndSign } from './terminal-status'
import type { TerminalStatus } from './terminal-status'
import { ANTIGRAVITY } from './texts'
import { agyDialogOutcome, agyToolActivity } from './transcript'

const LEFT_REASON = 'left the conversation before the agent read it'
const TERMINAL_AUTH_DETAIL = 'terminal_auth'

const text = (args: Record<string, unknown>, key: string) =>
  typeof args[key] === 'string' ? (args[key] as string) : ''

function withMeta(s: AgyState, meta: { cwd: string | null; transcriptPath: string | null }): AgyState {
  const root = meta.cwd ?? s.root
  const transcriptPath = meta.transcriptPath ?? s.transcriptPath
  if (root === s.root && transcriptPath === s.transcriptPath) return s

  return { ...s, root, transcriptPath }
}

function withStepCount(s: AgyState, count: number | null | undefined): AgyState {
  if (count === null || count === undefined) return s
  const nextCount = Math.max(s.lastStepCount ?? 0, count)
  if (nextCount === s.lastStepCount) return s

  return { ...s, lastStepCount: nextCount }
}

function settledTerminalTurn(s: AgyState): AgyState['terminalTurn'] {
  const at = s.terminal?.status.changedAt ?? s.terminalTurn?.startedAt ?? null

  return at === null ? null : { preHookWorkingAt: null, startedAt: at }
}

/** Ends a turn whose Stop never came, as the other hosts end one: its words and activity wait for a catch-up. */
function cutOff(s: AgyState, now: number): AgyState {
  return { ...cutOffTurn(s, now), stopAwaited: null, terminalTurn: settledTerminalTurn(s) }
}

function subagentIdOf(result: string): string | null {
  const start = result.indexOf('{')
  const end = result.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      const parsed: unknown = JSON.parse(result.slice(start, end + 1))
      if (typeof parsed === 'object' && parsed !== null) {
        const id = (parsed as Record<string, unknown>).conversationId
        if (typeof id === 'string' && id.trim() !== '') return id.trim()
      }
    } catch {
      // fall through to pattern match
    }
  }
  const match = /"conversationId"\s*:\s*"([^"]+)"/.exec(result)

  return match?.[1]?.trim() || null
}

function stopOfError(raw: string, at: number): Stop {
  const firstLine = raw.trim().split('\n')[0]?.trim() ?? ''
  const isRateLimit = /\b429\b|rate[_ -]?limit/i.test(firstLine)
  const isOverloaded = /\b(?:503|529)\b|overloaded/i.test(firstLine)
  const detail = isRateLimit ? 'rate_limit' : isOverloaded ? 'overloaded' : clip(firstLine, 120)

  return withApiError({ kind: 'api-error', detail, resets: null, at })
}

function stopOfTurnEnd(terminationReason: string, error: string, at: number): Stop | null {
  const message = error.trim()
  const isErrorReason = /error|fail/i.test(terminationReason)
  if (message === '' && !isErrorReason) return null

  return stopOfError(message || terminationReason, at)
}

function failHeldOnLeave(s: AgyState): AgyState {
  if (s.held.length === 0) return s
  let { lastActions, ledger, sent } = s
  const failedIds = new Set(s.held.map(h => h.deliveryId))
  for (const held of s.held) {
    const idMatched = Object.keys(lastActions).filter(id => {
      const delivery = lastActions[id]?.delivery
      const isPending = delivery?.state === 'queued' || delivery?.state === 'unconfirmed'
      return isPending && delivery.id === held.deliveryId
    })
    const sentRows = sent
      .filter(x => x.deliveryId === held.deliveryId && x.row !== null)
      .map(x => x.row)
      .filter((row): row is string => row !== null)
    const rows = [...new Set([...idMatched, ...sentRows])]
    const pendingDeliveryId = (last: AgyState['lastActions'][string] | undefined) => {
      const delivery = last?.delivery
      const isPending = delivery?.state === 'queued' || delivery?.state === 'unconfirmed'
      return isPending ? delivery.id : undefined
    }
    for (const id of rows) {
      const last = lastActions[id]
      if (!last) continue
      lastActions = withFailure(lastActions, [id], last.at, LEFT_REASON, pendingDeliveryId(last))
      if (last.kind === 'mark') ledger = reopenOnFailure(ledger, id, last.at)
    }
    const notified = ledger.closed.filter(c => c.doneNotification?.id === held.deliveryId && !rows.includes(c.id))
    lastActions = notified.reduce((actions, c) => {
      const last = actions[c.id]
      return last ? withFailure(actions, [c.id], last.at, LEFT_REASON, pendingDeliveryId(last)) : actions
    }, lastActions)
    ledger = refuseDoneNotification(ledger, held.deliveryId, LEFT_REASON)
  }
  sent = sent.filter(x => x.deliveryId === null || !failedIds.has(x.deliveryId))

  return { ...s, lastActions, ledger, sent, held: [] }
}

function permissionText(raw: string): string {
  return raw
    .trim()
    .replace(/^Approve\s+/i, '')
    .replace(/\?+$/, '')
    .trim()
}

function openDialogOf(status: TerminalStatus, now: number): AgyState['openDialog'] {
  if (status.reading.state !== 'blocked') return null
  const { dialog } = status.reading
  if (dialog.kind === 'auth') return null
  const dialogText = dialog.kind === 'permission' ? permissionText(dialog.text) : dialog.text.trim()

  return { kind: dialog.kind, text: dialogText, since: status.changedAt ?? now }
}

function applyTurnSign(
  s: AgyState,
  sign: ReturnType<typeof turnEndSign>,
  status: TerminalStatus,
  now: number,
): AgyState {
  switch (sign) {
    case 'end-now':
      return withClock(cutOff(s, now), now)
    case 'await-stop': {
      const error = status.reading.state === 'error' ? status.reading.msg : null
      const since = s.stopAwaited?.since ?? status.changedAt ?? now
      const stopAwaited = { since, error: error ?? s.stopAwaited?.error ?? null }

      return withClock({ ...s, stopAwaited }, now)
    }
    case 'running':
      return withClock({ ...s, stopAwaited: null }, now)
    case 'none':
      return withClock(s, now)
  }
}

/** Reconciles a turn starting at `PreInvocation 0` against a terminal status already saved after pre-hook `working`. */
function reconcileTurnStart(s: AgyState, now: number): AgyState {
  const preHookWorkingAt = s.terminalTurn?.preHookWorkingAt ?? null
  const startedAt = preHookWorkingAt ?? s.terminal?.status.changedAt ?? null
  const started: AgyState = {
    ...turnStarted(s, now),
    stopAwaited: null,
    terminalTurn: startedAt === null ? null : { preHookWorkingAt: null, startedAt },
  }
  if (preHookWorkingAt === null || started.terminal === null) return started
  const { status, foregroundPid } = started.terminal
  if (foregroundPid === null) return started
  // Subtract 1 ms when reconciling a non-working status so a same-millisecond working -> idle still ends the turn.
  const floor = status.reading.state === 'working' ? preHookWorkingAt : preHookWorkingAt - 1
  const sign = turnEndSign({ isTurnRunning: true, turnStartedAt: floor }, status, {
    agyPid: foregroundPid,
    foregroundPid,
  })

  return applyTurnSign(started, sign, status, now)
}

type Applied = {
  state: AgyState
  /** Notes print only on SessionStart and PreInvocation, the hooks whose injectSteps agy reads. */
  notes: string[]
  sentBy: SentBy | null
  /** Whether the hook starts `update.mjs`: `needsUpdate` holds, or `claimedStatusRefresh` claimed a mid-turn refresh. */
  update: 'none' | 'exchange' | 'status-refresh'
}

/** Whether a turn's end needs the transcript. The hook reads it only then. */
export function needsReply(e: TurnEvent): boolean {
  return e.kind === 'turn-end'
}

/**
 * Applies one turn event to the state of the session it names. `reply` is the turn's reply from the transcript, which
 * only `turn-end` reads. `isOpen` is whether the person can see the inbox, and `tab` names the tab they see.
 */
export function applyTurnEvent(
  s: AgyState,
  e: TurnEvent,
  { now, isOpen, reply, tab = null }: { now: number; isOpen: boolean; reply: string; tab?: ScreenTab | null },
): Applied {
  const plain = (state: AgyState, update: Applied['update'] = 'none'): Applied => ({
    state,
    notes: [],
    sentBy: null,
    update,
  })
  const withMidTurnRefresh = (state: AgyState): Applied => {
    const refreshed = claimedStatusRefresh(state, now)

    return plain(refreshed, refreshed !== state ? 'status-refresh' : 'none')
  }
  switch (e.kind) {
    case 'started': {
      const next: AgyState = { ...withMeta(s, e), endedAt: null }
      const note = startContext(ANTIGRAVITY, next, undefined)

      return {
        state: next,
        notes: note === null ? [] : [note],
        sentBy: null,
        update: needsUpdate(next) ? 'exchange' : 'none',
      }
    }
    case 'resumed': {
      const base: AgyState = { ...withMeta(s, e), endedAt: null }
      const unseen = isUnseen(base)
      const hasMissedTurns = base.presence.turnsStarted > base.presence.turnsApplied
      const hasMissedSteps = base.lastStepCount !== null && e.initialNumSteps > base.lastStepCount + 1
      const shouldMarkBehind = (unseen || hasMissedTurns || hasMissedSteps) && base.presence.ledgerState === 'current'
      const tracked = withStepCount(base, e.initialNumSteps)
      const next: AgyState = shouldMarkBehind
        ? { ...tracked, presence: { ...tracked.presence, ledgerState: 'behind' } }
        : tracked
      const note = startContext(ANTIGRAVITY, next, unseen ? undefined : 'resume')

      return {
        state: next,
        notes: note === null ? [] : [note],
        sentBy: null,
        update: needsUpdate(next) ? 'exchange' : 'none',
      }
    }
    case 'left': {
      const cut = statusChanged(cutOff(s, now), o => childrenCutOff(o, now))
      const failed = failHeldOnLeave(cut)

      return plain({ ...failed, openDialog: null, stopAwaited: null, signInSince: null, endedAt: now })
    }
    case 'prompt': {
      const r = notePrompt(ANTIGRAVITY, withStepCount(withMeta(s, e), e.initialNumSteps), e.text, isOpen)

      return {
        state: r.sentBy === null ? messageTyped(r.state, now) : r.state,
        notes: r.notes,
        sentBy: r.sentBy,
        update: 'none',
      }
    }
    case 'continuation':
      return plain(startTurn(withStepCount(withMeta(s, e), e.initialNumSteps)))
    case 'turn-start':
      return plain(reconcileTurnStart(s, now))
    case 'turn-cut-off':
      return plain(cutOff(s, now))
    case 'tool': {
      let next = withStepCount(s, e.stepIdx === null || e.stepIdx === undefined ? null : e.stepIdx + 1)
      next = noteActivity(next, agyToolActivity(e.toolCall.name, e.toolCall.args))
      if (e.toolCall.name === 'run_command') {
        const command = text(e.toolCall.args, 'CommandLine')
        next = noteCommandOutput(next, command, e.result)
        next = statusChanged(next, o => delegatesRan(o, command, now))
      } else if (e.toolCall.name === 'invoke_subagent') {
        const ref = subagentIdOf(e.result)
        const name = text(e.toolCall.args, 'Role') || text(e.toolCall.args, 'TypeName') || 'subagent'
        if (ref !== null) next = statusChanged(next, o => childStarted(o, { ref, kind: 'subagent', name }, now))
      }

      return withMidTurnRefresh(next)
    }
    case 'dialog-answered': {
      const stepped = withStepCount(s, e.stepIdx === null || e.stepIdx === undefined ? null : e.stepIdx + 1)
      const questions = dialogQuestions(e.toolCall.args.questions)
      const outcome = agyDialogOutcome(questions, e.result, e.error)
      const noted = noteActivity(stepped, dialogActivity(questions, outcome))
      const linked =
        outcome.kind === 'answered'
          ? noteAnsweredDialog(noted, questions, outcome, now)
          : questions.length > 0
            ? noteDialog(noted, null, questions)
            : noted

      return withMidTurnRefresh({ ...linked, openDialog: null })
    }
    case 'child-activity': {
      const isEnded = e.hook === 'Stop' && e.fullyIdle !== false

      return plain(statusChanged(s, o => (isEnded ? childEnded(o, e.child, now) : childWorked(o, e.child, now))))
    }
    case 'task-list': {
      const stepped = withStepCount(s, e.stepIdx === null || e.stepIdx === undefined ? null : e.stepIdx + 1)

      return plain({
        ...stepped,
        hostTasks: e.steps.map((step, i) => ({ id: String(i + 1), text: step.title, status: step.status })),
      })
    }
    case 'turn-paused':
      return plain(s.lastStepCount === null ? s : withStepCount(s, s.lastStepCount + 1))
    case 'turn-end': {
      const awaitedStop =
        s.stopAwaited?.error !== null && s.stopAwaited?.error !== undefined
          ? stopOfError(s.stopAwaited.error || 'error', now)
          : null
      const stop = stopOfTurnEnd(e.terminationReason, e.error, now) ?? awaitedStop
      const stepped = s.lastStepCount !== null && reply.trim() !== '' ? withStepCount(s, s.lastStepCount + 1) : s
      const terminalTurn = settledTerminalTurn(stepped)
      if (stepped.presence.isTurnRunning) {
        const ended = endTurn(ANTIGRAVITY, turnEnded(stepped, now, now), reply, isOpen, { tab })
        const next: AgyState = { ...ended, stop, stopAwaited: null, terminalTurn }

        return plain(next, needsUpdate(next) ? 'exchange' : 'none')
      }
      const isLateForCutOff = stepped.turn.cutOff !== undefined
      if (isLateForCutOff) {
        const ended = endTurn(ANTIGRAVITY, turnEnded(stepped, now, now), reply, isOpen, { tab })
        const ledgerState = ended.presence.ledgerState === 'failed' ? 'failed' : 'behind'
        const next: AgyState = {
          ...ended,
          stop,
          stopAwaited: null,
          terminalTurn,
          presence: { ...ended.presence, ledgerState },
        }

        return plain(next, needsUpdate(next) ? 'exchange' : 'none')
      }

      return stop === null ? plain(stepped) : plain({ ...stepped, stop, stopAwaited: null, terminalTurn })
    }
  }
}

function nextTerminalTurn(s: AgyState, status: TerminalStatus): AgyState['terminalTurn'] {
  if (status.reading.state === 'other-program') return null
  if (!s.presence.isTurnRunning) {
    if (status.reading.state === 'working') {
      const preHookWorkingAt = s.terminalTurn?.preHookWorkingAt ?? status.changedAt
      return { preHookWorkingAt, startedAt: s.terminalTurn?.startedAt ?? null }
    }

    return s.terminalTurn
  }
  const entersWorking = status.reading.state === 'working' && s.terminal?.status.reading.state !== 'working'
  if (entersWorking && status.changedAt !== null) return { preHookWorkingAt: null, startedAt: status.changedAt }

  return s.terminalTurn
}

/** Saves one terminal status of the agy process, and applies it: the turn's end, the open dialog and a sign-in stop. */
export function withTerminalStatus(
  s: AgyState,
  status: TerminalStatus,
  { now, agyPid, foregroundPid }: { now: number; agyPid: number; foregroundPid: number | null },
): AgyState {
  const effectivePid = foregroundPid ?? s.terminal?.foregroundPid ?? null
  if (effectivePid !== agyPid) return s
  if (status.reading.state === 'unreadable') return s

  const isAuthBlocked = status.reading.state === 'blocked' && status.reading.dialog.kind === 'auth'
  const signInSince = isAuthBlocked ? (s.signInSince ?? status.changedAt ?? now) : null
  const isTerminalAuthStop = s.stop?.kind === 'sign-in' && s.stop.detail === TERMINAL_AUTH_DETAIL
  const stop = !isAuthBlocked && isTerminalAuthStop ? null : s.stop
  const openDialog = openDialogOf(status, now)

  const terminalTurn = nextTerminalTurn(s, status)
  const floorAt = s.terminalTurn?.startedAt ?? s.presence.turnStartedAt
  const sign = turnEndSign({ isTurnRunning: s.presence.isTurnRunning, turnStartedAt: floorAt }, status, {
    agyPid,
    foregroundPid: effectivePid,
  })
  const base: AgyState = {
    ...s,
    terminal: { status, foregroundPid: effectivePid },
    terminalTurn,
    openDialog,
    signInSince,
    stop,
  }

  return applyTurnSign(base, sign, status, now)
}

/**
 * Ends a turn whose Stop has been overdue for STOP_GRACE_MS, and shows a sign-in stop once it has lasted
 * SIGN_IN_SETTLE_MS. The server calls it each second.
 */
export function withClock(s: AgyState, now: number): AgyState {
  let next = s
  const isStopOverdue = next.stopAwaited !== null && now - next.stopAwaited.since >= STOP_GRACE_MS
  if (isStopOverdue && next.stopAwaited !== null) {
    const error = next.stopAwaited.error
    const ended = cutOff(next, now)
    next = error === null ? ended : { ...ended, stop: stopOfError(error || 'error', now) }
  }
  const isSignInSettled = next.signInSince !== null && now - next.signInSince >= SIGN_IN_SETTLE_MS && next.stop === null
  if (isSignInSettled)
    next = {
      ...next,
      stop: { kind: 'sign-in', apiError: null, detail: TERMINAL_AUTH_DETAIL, resets: null, at: now },
    }

  return next
}
