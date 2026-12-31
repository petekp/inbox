import type { DelegateRead } from '../../core/remote/hc-terminals'
import { dialogActivity, dialogQuestions } from '../../core/domain/catch-up-text'
import { childrenCutOff, childStarted, childWorked, delegatesRan } from '../../core/domain/children'
import { noteAnsweredDialog, noteDialog } from '../../core/domain/dialogs'
import type { ScreenTab } from '../../core/domain/inbox-text'
import { typedSinceTurn } from '../../core/domain/presence'
import { leavesWork } from '../../core/domain/server-command'
import { childEnded } from '../../core/domain/status-children'
import { withApiError } from '../../core/domain/stops'
import { clip } from '../../core/domain/text'
import { claimedStatusRefresh, isUnseen, needsUpdate, statusChanged } from '../../core/runtime/session-status'
import {
  compacted,
  cutOffTurn,
  endTurn,
  messageTyped,
  noteActivity,
  noteCommandOutput,
  notePrompt,
  startContext,
  startTurn,
  turnEnded,
  withProcessGone,
  withWorkLeft,
  turnStarted,
  withTypedTime,
} from '../../core/runtime/session-turns'
import type { SentBy } from '../../core/runtime/message-moves'
import type { Stop } from '../../types'
import { LEFT_REASON } from './deliver'
import type { TurnEvent } from './hook-events'
import { agyAsk } from './permission-words'
import type { AgyState } from './state'
import { SIGN_IN_SETTLE_MS, STOP_GRACE_MS, turnEndSign } from './terminal-status'
import type { TerminalStatus } from './terminal-status'
import type { Host } from '../../core/domain/model-text'
import { ANTIGRAVITY } from './texts'
import { agyDialogOutcome, agyToolActivity, textArg } from './transcript'
import { refusedUnread, unreadIds } from './unread'

const TERMINAL_AUTH_DETAIL = 'terminal_auth'

function withMeta(s: AgyState, meta: { cwd: string | null; transcriptPath: string | null }): AgyState {
  const root = meta.cwd ?? s.root
  const transcriptPath = meta.transcriptPath ?? s.transcriptPath
  const isUnchanged = root === s.root && transcriptPath === s.transcriptPath && s.conversationUnknownSince === null
  if (isUnchanged) return s

  return { ...s, root, transcriptPath, conversationUnknownSince: null }
}

/** The step count after the step agy numbers `stepIdx`, from 0. */
const stepCountAt = (stepIdx: number | null | undefined) =>
  stepIdx === null || stepIdx === undefined ? null : stepIdx + 1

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

/**
 * Closes the dialog a hook reported, in Antigravity.app: it holds its turn, so none is open once that turn ended or the
 * next began. In agy CLI the terminal's status opens and closes every dialog.
 */
const withoutHookDialog = (s: AgyState): AgyState => (s.terminal === null ? { ...s, openDialog: null } : s)

/** Ends the turn that ran the person's `/inbox`. A turn cut off before it keeps its words for a catch-up. */
function commandEnded(s: AgyState): AgyState {
  const presence = { ...s.presence, isTurnRunning: false, turnStartedAt: null }

  return { ...withoutHookDialog(s), presence, isCommandTurn: false, turnProcess: undefined }
}

/** Ends a turn whose Stop never came, as the other hosts end one: its words and activity wait for a catch-up. */
function cutOff(s: AgyState, now: number): AgyState {
  if (s.isCommandTurn) return commandEnded(s)

  return { ...cutOffTurn(withoutHookDialog(s), now), stopAwaited: null, terminalTurn: settledTerminalTurn(s) }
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
      /* Fall back to regex extraction for non-JSON error output. */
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

function openDialogOf(status: TerminalStatus, now: number): AgyState['openDialog'] {
  if (status.reading.state !== 'blocked') return null
  const { dialog } = status.reading
  if (dialog.kind === 'auth') return null
  const asked = dialog.kind === 'permission' ? agyAsk(dialog.text) : { text: dialog.text.trim() }

  return { kind: dialog.kind, ...asked, since: status.changedAt ?? now }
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
  const sign = turnEndSign({ isTurnRunning: true, turnStartedAt: floor }, status)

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

/**
 * Applies one turn event to the state of the session it names. `reply` is the turn's reply from the transcript, which
 * only `turn-end` reads. `compaction` is the step index of a compaction that replaced the inbox text the agent last
 * read, which only `prompt` reads, and only once for each compaction. `isOpen` is whether the person can see the inbox, and `tab` names the tab they see.
 * `delegate` names the session that started this one, which the inbox text beside a prompt names.
 */
export function applyTurnEvent(
  s: AgyState,
  e: TurnEvent,
  {
    now,
    isOpen,
    reply,
    running = [null],
    tab = null,
    compaction = null,
    delegate = null,
    host = ANTIGRAVITY,
  }: {
    now: number
    isOpen: boolean
    reply: string
    /** The commands that still run, with null for work not named. */
    running?: readonly (string | null)[]
    tab?: ScreenTab | null
    compaction?: number | null
    delegate?: DelegateRead
    host?: Host
  },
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
      const next: AgyState = { ...withMeta(withProcessGone(s), e), endedAt: null }
      const note = startContext(host, next, undefined)

      return {
        state: next,
        notes: note === null ? [] : [note],
        sentBy: null,
        update: needsUpdate(next) ? 'exchange' : 'none',
      }
    }
    case 'resumed': {
      const base: AgyState = { ...withMeta(withProcessGone(s), e), endedAt: null }
      const unseen = isUnseen(base)
      const hasMissedTurns = base.presence.turnsStarted > base.presence.turnsApplied
      const hasMissedSteps = base.lastStepCount !== null && e.initialNumSteps > base.lastStepCount + 1
      const shouldMarkBehind = (unseen || hasMissedTurns || hasMissedSteps) && base.presence.ledgerState === 'current'
      const tracked = withStepCount(base, e.initialNumSteps)
      const next: AgyState = shouldMarkBehind
        ? { ...tracked, presence: { ...tracked.presence, ledgerState: 'behind' } }
        : tracked
      const note = startContext(host, next, unseen ? undefined : 'resume')

      return {
        state: next,
        notes: note === null ? [] : [note],
        sentBy: null,
        update: needsUpdate(next) ? 'exchange' : 'none',
      }
    }
    case 'left': {
      const cut = statusChanged(withProcessGone(cutOff(s, now)), o => childrenCutOff(o, now))
      const failed = refusedUnread(cut, unreadIds(cut), LEFT_REASON)

      return plain({
        ...failed,
        openDialog: null,
        stopAwaited: null,
        signInSince: null,
        endedAt: now,
        turnProcess: undefined,
        turnStartStep: undefined,
      })
    }
    case 'prompt': {
      const isNewCompaction = compaction !== null && compaction > (s.compactionCheckpoint ?? -1)
      const told = isNewCompaction ? { ...compacted(s), compactionCheckpoint: compaction } : s
      const base = withStepCount(withMeta(withoutHookDialog(told), e), e.initialNumSteps)
      const r = notePrompt(host, base, e.text, isOpen, delegate, true, now)
      const turnStartStep = e.initialNumSteps ?? base.lastStepCount ?? 0
      const typed = typedSinceTurn(s, e.text, now)
      const next = {
        ...(r.sentBy === null ? withTypedTime(messageTyped(r.state, now, e.text, delegate), typed) : r.state),
        turnStartStep,
        isCommandTurn: false,
      }

      return {
        state: next,
        notes: r.notes,
        sentBy: r.sentBy,
        update: 'none',
      }
    }
    case 'continuation': {
      const base = withStepCount(withMeta(withoutHookDialog(s), e), e.initialNumSteps)
      const turnStartStep = e.initialNumSteps ?? base.lastStepCount ?? 0
      return plain({ ...startTurn(base), turnStartStep, isCommandTurn: false })
    }
    case 'turn-start':
      return plain(reconcileTurnStart(s, now))
    case 'command-start': {
      const base = withStepCount(withMeta(withoutHookDialog(s), e), e.initialNumSteps)
      const turnStartStep = e.initialNumSteps ?? base.lastStepCount ?? 0
      const presence = { ...base.presence, isTurnRunning: true, turnStartedAt: now }

      return plain({ ...base, presence, turnStartStep, isCommandTurn: true })
    }
    case 'command-tool':
      return plain(withStepCount(s, stepCountAt(e.stepIdx)))
    case 'command-end': {
      const stepped = s.lastStepCount === null ? s : withStepCount(s, s.lastStepCount + 1)

      return plain(commandEnded(stepped))
    }
    case 'turn-cut-off':
      return plain({ ...cutOff(s, now), turnProcess: undefined })
    case 'tool': {
      let next = withStepCount(s, stepCountAt(e.stepIdx))
      next = noteActivity(next, agyToolActivity(e.toolCall.name, e.toolCall.args))
      if (e.toolCall.name === 'run_command') {
        const command = textArg(e.toolCall.args, 'CommandLine')
        next = noteCommandOutput(next, command, e.result)
        next = statusChanged(next, o => delegatesRan(o, command, now))
      } else if (e.toolCall.name === 'invoke_subagent') {
        const ref = subagentIdOf(e.result)
        const name = textArg(e.toolCall.args, 'Role') || textArg(e.toolCall.args, 'TypeName') || 'subagent'
        if (ref !== null) next = statusChanged(next, o => childStarted(o, { ref, kind: 'subagent', name }, now))
      }

      return withMidTurnRefresh(next)
    }
    case 'dialog-asked': {
      const [question] = dialogQuestions(e.toolCall.args.questions)
      const canClose = s.presence.isTurnRunning

      return plain(
        question && canClose ? { ...s, openDialog: { kind: 'question', text: question.question, since: now } } : s,
      )
    }
    case 'dialog-answered': {
      const stepped = withStepCount(s, stepCountAt(e.stepIdx))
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
      const stepped = withStepCount(s, stepCountAt(e.stepIdx))

      return plain({
        ...stepped,
        hostTasks: e.steps.map((step, i) => ({ id: String(i + 1), text: step.title, status: step.status })),
      })
    }
    case 'turn-end': {
      const awaitedStop =
        s.stopAwaited?.error !== null && s.stopAwaited?.error !== undefined
          ? stopOfError(s.stopAwaited.error || 'error', now)
          : null
      const stop = stopOfTurnEnd(e.terminationReason, e.error, now) ?? awaitedStop
      const closed = withoutHookDialog(s)
      const stepped =
        s.lastStepCount !== null && reply.trim() !== '' ? withStepCount(closed, s.lastStepCount + 1) : closed
      const terminalTurn = settledTerminalTurn(stepped)
      const isRunning = stepped.presence.isTurnRunning
      const isLateForCutOff = stepped.turn.cutOff !== undefined
      if (isRunning || isLateForCutOff) {
        const isWorkLeft = !e.fullyIdle && leavesWork(running)
        const ended = endTurn(host, withWorkLeft(turnEnded(stepped, now, now), isWorkLeft), reply, isOpen, now, { tab })
        const { ledgerState } = ended.presence
        const presence = isRunning
          ? ended.presence
          : { ...ended.presence, ledgerState: ledgerState === 'failed' ? ('failed' as const) : ('behind' as const) }
        const next: AgyState = {
          ...ended,
          stop,
          stopAwaited: null,
          terminalTurn,
          presence,
          turnProcess: undefined,
        }

        return plain(next, needsUpdate(next) ? 'exchange' : 'none')
      }

      return stop === null
        ? plain(stepped)
        : plain({ ...stepped, stop, stopAwaited: null, terminalTurn, turnProcess: undefined })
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
  const saved = s.terminal?.foregroundPid === effectivePid ? s.terminal.status : null
  const isStale = saved?.changedAt != null && status.changedAt !== null && status.changedAt < saved.changedAt
  if (isStale) return s

  const isAuthBlocked = status.reading.state === 'blocked' && status.reading.dialog.kind === 'auth'
  const signInSince = isAuthBlocked ? (s.signInSince ?? status.changedAt ?? now) : null
  const isTerminalAuthStop = s.stop?.kind === 'sign-in' && s.stop.detail === TERMINAL_AUTH_DETAIL
  const stop = !isAuthBlocked && isTerminalAuthStop ? null : s.stop
  const openDialog = openDialogOf(status, now)
  const shown = saved?.reading.state
  const isReplyShown = !s.presence.isTurnRunning || s.stopAwaited !== null
  // `working` stays after a reply while background work runs.
  const isReplyWorking = shown === 'working' && !s.presence.isTurnRunning
  const isEndShown = shown === 'done' || shown === 'error' || shown === 'plan-review' || isReplyWorking
  const isIdleAfterReply = isReplyShown && isEndShown && status.reading.state === 'idle'
  const conversationUnknownSince = isIdleAfterReply ? (status.changedAt ?? now) : s.conversationUnknownSince

  const terminalTurn = nextTerminalTurn(s, status)
  const floorAt = s.terminalTurn?.startedAt ?? s.presence.turnStartedAt
  const sign = turnEndSign({ isTurnRunning: s.presence.isTurnRunning, turnStartedAt: floorAt }, status)
  const base: AgyState = {
    ...s,
    terminal: { status, foregroundPid: effectivePid },
    terminalTurn,
    openDialog,
    signInSince,
    stop,
    conversationUnknownSince,
  }

  return applyTurnSign(base, sign, status, now)
}

/**
 * Ends a turn whose Stop has been overdue for STOP_GRACE_MS, and shows a sign-in stop once it has lasted
 * SIGN_IN_SETTLE_MS. The server calls it each second.
 */
export function withClock(s: AgyState, now: number): AgyState {
  let next = s
  const awaited = next.stopAwaited
  if (awaited !== null && now - awaited.since >= STOP_GRACE_MS) {
    const { error } = awaited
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
