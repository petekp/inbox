import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import { saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { refuseDoneNotification, reopenOnFailure, withFailure } from '../../core/view/press-reducer'
import type { LastAction, Session } from '../../types'
import type { PromptReading } from './terminal-status'

/** How long a sent message may wait for its prompt to reach agy's hooks before its delivery reads unconfirmed. */
const ARRIVAL_WAIT_MS = 60_000

/**
 * How long after agy goes idle from a reply the server waits before reading which conversation it holds. `/clear`
 * makes that change at Enter and opens the new conversation's lock about 50 ms later.
 */
const LOCK_SETTLE_MS = 500

// Ctrl-U clears agy's prompt without firing a hook or changing its idle status.
const PROMPT_RECHECK_MS = 500

/** How long agy's prompt may stay unrecognized before a held message is refused with the reason, never held unseen. */
const UNRECOGNIZED_PROMPT_MS = 5_000

/** `hc send`'s exit when the terminal has a dialog open: typing would answer it, so it typed nothing. */
export const HC_BLOCKED_EXIT = 9

export const LEFT_REASON = 'left the conversation before the agent read it'
const RESTARTED_REASON = 'the inbox restarted before agy was free to read it'

/**
 * A message held back from agy: until the running turn ends, or until the open dialog closes. `blockedAt` is the time,
 * on Herdr's clock, of the terminal status read before `hc send` last found a dialog open, so the message waits for a
 * newer status.
 */
export type HeldMessage = { text: string; deliveryId: string; waitsFor: 'turn' | 'dialog'; blockedAt?: number }

type TerminalReading = { status: { reading: { state: string }; changedAt: number | null } } | null

type Holding = Session & {
  sessionId: string
  held: HeldMessage[]
  openDialog: unknown
  terminal: TerminalReading
  endedAt: number | null
  conversationUnknownSince: number | null
}

/** Starts a command and resolves when it exits, however long that takes, or when `signal` aborts it. */
type Exec = (args: string[], signal: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>

type SendResult = { kind: 'sent' } | { kind: 'blocked' } | { kind: 'failed'; reason: string }

function pendingDeliveryId(last: LastAction | undefined): string | undefined {
  const delivery = last?.delivery
  const isPending = delivery?.state === 'queued' || delivery?.state === 'unconfirmed'

  return isPending ? delivery.id : undefined
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * The messages agy has not read: those held back, and those typed whose prompt has not reached the hooks while their
 * press still waits. A message whose press settled as unconfirmed may have been read, as when it joined a draft.
 */
export function unreadIds(s: Holding): string[] {
  const isWaiting = (x: Holding['sent'][number]) => x.phase !== 'uncertain' && x.phase !== 'accepted'
  const typed = s.sent.flatMap(x => (x.deliveryId !== null && isWaiting(x) ? [x.deliveryId] : []))

  return [...new Set([...s.held.map(h => h.deliveryId), ...typed])]
}

/**
 * Refuses the unread messages `deliveryIds` as a refused send does: their rows read Not sent with `reason`, an answer
 * they carried reopens its question, and Done rows they woke wake again. For messages agy will not read, as after the
 * session ended or the inbox restarted.
 */
export function refusedUnread<S extends Holding>(s: S, deliveryIds: readonly string[], reason: string): S {
  const refused = new Set(deliveryIds)
  const isUnread =
    s.held.some(h => refused.has(h.deliveryId)) || s.sent.some(x => x.deliveryId !== null && refused.has(x.deliveryId))
  if (!isUnread) return s
  let { lastActions, ledger } = s
  for (const deliveryId of refused) {
    const sentRows = s.sent.flatMap(x => (x.deliveryId === deliveryId && x.row !== null ? [x.row] : []))
    const pendingRows = Object.keys(lastActions).filter(id => pendingDeliveryId(lastActions[id]) === deliveryId)
    const rows = [...new Set([...pendingRows, ...sentRows])]
    for (const id of rows) {
      const last = lastActions[id]
      if (!last) continue
      lastActions = withFailure(lastActions, [id], last.at, reason, deliveryId)
      const now = lastActions[id]
      const isRowFailed = now?.delivery?.state === 'failed' && now.delivery.id === deliveryId
      if (isRowFailed && last.kind === 'mark') ledger = reopenOnFailure(ledger, id, last.at)
    }
    const woken = ledger.closed.filter(c => c.doneNotification?.id === deliveryId && !rows.includes(c.id))
    lastActions = woken.reduce((actions, c) => {
      const last = actions[c.id]
      return last ? withFailure(actions, [c.id], last.at, reason, deliveryId) : actions
    }, lastActions)
    ledger = refuseDoneNotification(ledger, deliveryId, reason)
  }

  return {
    ...s,
    lastActions,
    ledger,
    sent: s.sent.filter(x => x.deliveryId === null || !refused.has(x.deliveryId)),
    held: s.held.filter(h => !refused.has(h.deliveryId)),
  }
}

/** Saves the refusal of held messages to the commands they carried, read from the state before the refusal. */
export async function saveRefusedCommands(
  commands: CommandStore | undefined,
  before: Session,
  deliveryIds: readonly string[],
  reason: string,
): Promise<void> {
  const outcome = { state: 'rejected' as const, reason }
  for (const id of deliveryIds) {
    const ids = before.sent.find(sent => sent.deliveryId === id)?.commandIds ?? []
    await saveDeliveryOutcome(commands, { ids, arrived: false }, id, outcome)
  }
}

/** Whether a message `hc send` found a dialog in front of still waits: the terminal shows no newer status since. */
function isStillBlocked(h: HeldMessage, terminal: TerminalReading): boolean {
  if (h.blockedAt === undefined) return false
  if (!terminal) return true

  return terminal.status.reading.state === 'blocked' || (terminal.status.changedAt ?? 0) <= h.blockedAt
}

/**
 * A cleared draft and /clear can both leave agy idle. A send needs a clear prompt and the original conversation.
 * Recheck before launch. After launch, losing the acknowledgement does not prove that nothing was typed.
 */
export function agyDelivery<S extends Holding>({
  exec,
  hc,
  terminal,
  read,
  update,
  refuse,
  log,
  conversations,
  watchLocks,
  arrivalWaitMs = ARRIVAL_WAIT_MS,
  lockSettleMs = LOCK_SETTLE_MS,
  readPrompt,
  serialize = attempt => attempt(),
  recheckMs = PROMPT_RECHECK_MS,
  unrecognizedPromptMs = UNRECOGNIZED_PROMPT_MS,
}: {
  exec: Exec
  /** The `hc` program, once the server found one that runs. */
  hc: () => string | null
  terminal: string
  read(): Promise<S>
  update(change: (s: S) => S): Promise<S>
  refuse(deliveryIds: string[], reason: string): Promise<void>
  log: (text: string) => void
  /** The conversation ids agy holds open, or null when they cannot be read. Without it, none can be read. */
  conversations?: () => Promise<readonly string[] | null>
  /** A null notification means the watch failed. A null return means it could not start. */
  watchLocks?: (changed: (conversationId: string | null) => void) => (() => void) | null
  arrivalWaitMs?: number
  lockSettleMs?: number
  readPrompt?: (program: string) => Promise<PromptReading>
  serialize?: (attempt: () => Promise<boolean>) => Promise<boolean>
  recheckMs?: number
  unrecognizedPromptMs?: number
}) {
  const waiters = new Map<string, (outcome: SendOutcome) => void>()
  let isDraining = false
  let isDrainAgain = false
  let isStopped = false
  let sending: { deliveryId: string; abort: AbortController } | null = null
  const joining = new Set<string>()
  let arriving: { deliveryId: string; timer: ReturnType<typeof setTimeout> } | null = null

  const settle = (deliveryId: string, outcome: SendOutcome) => {
    if (isStopped) return
    waiters.get(deliveryId)?.(outcome)
    waiters.delete(deliveryId)
  }
  const left = (deliveryId: string) => settle(deliveryId, { state: 'rejected', reason: LEFT_REASON })
  const readExit = (program: string, r: { code: number; stdout: string; stderr: string }): SendResult => {
    if (r.code === 0) return { kind: 'sent' }
    if (r.code === HC_BLOCKED_EXIT) return { kind: 'blocked' }
    if (r.code === UNSTARTABLE_CODE) return { kind: 'failed', reason: `${program} could not start` }
    const why = r.stderr.trim() || r.stdout.trim()

    return { kind: 'failed', reason: `hc send exited ${r.code}${why ? `: ${why}` : ''}` }
  }
  let unknownSince: number | null = null
  let settleUntil = 0
  let unwatchAll: (() => void) | null = null
  let sawDraft = false
  let unrecognizedSince: number | null = null
  let retry: ReturnType<typeof setTimeout> | null = null
  const cancelRetry = () => {
    if (retry) clearTimeout(retry)
    retry = null
  }
  const checkLater = (ms = recheckMs) => {
    if (retry || isStopped) return
    retry = setTimeout(() => {
      retry = null
      void drainInBackground()
    }, ms)
    retry.unref?.()
  }
  const busy = (s: S, first: HeldMessage) =>
    s.presence.isTurnRunning || s.openDialog !== null || isStillBlocked(first, s.terminal)

  const noteIdle = (s: S) => {
    const since = s.conversationUnknownSince
    if (since !== null && since !== unknownSince) settleUntil = Date.now() + lockSettleMs
    unknownSince = since
  }
  const promptNow = (program: string): Promise<PromptReading> =>
    readPrompt ? readPrompt(program).catch(() => ({ is: 'wait' as const })) : Promise.resolve({ is: 'empty' as const })
  /**
   * Holds `first` while the prompt is not empty, and refuses it once the prompt stayed unrecognized too long. The window
   * describes the screen, so the messages after a refusal fail at their first unrecognized read.
   */
  const promptHeld = async (first: HeldMessage, prompt: PromptReading): Promise<boolean> => {
    if (prompt.is === 'draft') sawDraft = true
    if (prompt.is !== 'unrecognized') unrecognizedSince = null
    else unrecognizedSince ??= Date.now()
    const isRefused = unrecognizedSince !== null && Date.now() - unrecognizedSince >= unrecognizedPromptMs
    if (prompt.is !== 'unrecognized' || !isRefused) {
      checkLater()
      return false
    }
    log(`agy delivery: ${prompt.why}`)
    await update(x => (x.endedAt !== null ? x : { ...x, held: x.held.filter(h => h.deliveryId !== first.deliveryId) }))
    settle(first.deliveryId, { state: 'rejected', reason: prompt.why })
    return true
  }
  const isArrived = (s: S, deliveryId: string) => !s.sent.some(sent => sent.deliveryId === deliveryId)
  const isInFlight = (id: string) => id === sending?.deliveryId || id === arriving?.deliveryId || joining.has(id)

  /** Sends the oldest held message when nothing holds it back. Resolves true when the next one may go at once. */
  const sendNext = async (): Promise<boolean> => {
    if (arriving || isStopped) return false
    const program = hc()
    if (program === null) return false
    const s = await read()
    if (s.endedAt !== null || isStopped) return false
    const first = s.held[0]
    if (!first) return false
    if (!waiters.has(first.deliveryId)) {
      await refuse([first.deliveryId], RESTARTED_REASON)
      return true
    }
    // The unrecognized-prompt window counts unbroken reads only, so a turn or a lock wait restarts it.
    if (busy(s, first)) {
      unrecognizedSince = null
      return false
    }
    noteIdle(s)
    const settleLeft = settleUntil - Date.now()
    if (settleLeft > 0) {
      unrecognizedSince = null
      checkLater(settleLeft)
      return false
    }
    const abort = new AbortController()
    const sameConversation = async () => {
      const ids = await conversations?.().catch(() => null)
      return ids?.length === 1 && ids[0] === s.sessionId
    }
    let launched = false
    const unwatch =
      watchLocks?.(id => {
        if (id === s.sessionId) return
        if (!launched || id === null) abort.abort()
        else
          void sameConversation().then(same => {
            if (!same) abort.abort()
          })
      }) ?? null
    const open = conversations ? await conversations().catch(() => null) : null
    const isLockUnread = unwatch === null || open === null || open.length === 0
    // Without the locks, a hook names the conversation after a reply left it unknown, as before the lock check.
    const verified = isLockUnread ? s.conversationUnknownSince === null : open?.length === 1 && open[0] === s.sessionId
    if (!verified || abort.signal.aborted || isStopped) {
      unwatch?.()
      unrecognizedSince = null
      // A held answer waits for a lock event or a save: the process-wide watcher and `onSaved` drain on both.
      const isLockCheckCutShort = abort.signal.aborted
      const isWatcherRunning = unwatchAll !== null
      if (conversations && (isLockCheckCutShort || !isWatcherRunning)) checkLater()
      return false
    }
    const prompt = await promptNow(program)
    if (prompt.is !== 'empty') {
      unwatch?.()
      return promptHeld(first, prompt)
    }
    unrecognizedSince = null
    // Submitting /clear empties the prompt before agy opens the next conversation's lock.
    if (sawDraft && lockSettleMs > 0) {
      sawDraft = false
      settleUntil = Date.now() + lockSettleMs
      unwatch?.()
      checkLater(lockSettleMs)
      return false
    }
    const current = await read().catch(err => {
      unwatch?.()
      throw err
    })
    const dropped = current.endedAt !== null || current.held[0]?.deliveryId !== first.deliveryId
    const changed =
      current.terminal?.status.changedAt !== s.terminal?.status.changedAt ||
      current.conversationUnknownSince !== s.conversationUnknownSince ||
      busy(current, first)
    if (isStopped || dropped || changed || abort.signal.aborted || !waiters.has(first.deliveryId)) {
      unwatch?.()
      if (!isStopped && !dropped && !busy(current, first)) checkLater()
      return false
    }

    cancelRetry()
    const statusBefore = current.terminal?.status.changedAt ?? 0
    sending = { deliveryId: first.deliveryId, abort }
    launched = true
    // A person can start another draft after the last check while hc is still waiting to type.
    let guard: ReturnType<typeof setTimeout> | undefined
    const guardPrompt = () => {
      if (!readPrompt || abort.signal.aborted || sending?.abort !== abort) return
      guard = setTimeout(async () => {
        if ((await promptNow(program)).is === 'draft') abort.abort()
        else guardPrompt()
      }, recheckMs)
      guard.unref?.()
    }
    guardPrompt()
    const r = await exec([program, 'send', terminal, first.text], abort.signal)
      .then(
        x => readExit(program, x),
        (e: unknown): SendResult => ({ kind: 'failed', reason: message(e) }),
      )
      .finally(() => {
        sending = null
        clearTimeout(guard)
        unwatch?.()
      })
    if (isStopped) return false
    const next = await update(x => {
      if (x.endedAt !== null) return x
      const held =
        r.kind === 'blocked'
          ? x.held.map(h =>
              h.deliveryId === first.deliveryId ? { ...h, waitsFor: 'dialog' as const, blockedAt: statusBefore } : h,
            )
          : x.held.filter(h => h.deliveryId !== first.deliveryId)

      return { ...x, held }
    })
    if (isStopped) return false
    if (next.endedAt !== null) {
      left(first.deliveryId)
      return false
    }
    if (isArrived(next, first.deliveryId)) {
      settle(first.deliveryId, { state: 'accepted', queuedId: null })
      return true
    }
    if (r.kind === 'blocked') return false
    if (r.kind === 'failed' && !abort.signal.aborted) {
      settle(first.deliveryId, { state: 'rejected', reason: r.reason })
      return true
    }
    const timer = setTimeout(() => {
      arriving = null
      settle(first.deliveryId, { state: 'unconfirmed', reason: 'agy did not show the message starting a turn' })
      void drainInBackground()
    }, arrivalWaitMs)
    timer.unref?.()
    arriving = { deliveryId: first.deliveryId, timer }

    return false
  }

  const drain = async (): Promise<void> => {
    if (isStopped) return
    if (isDraining) {
      isDrainAgain = true
      return
    }
    isDraining = true
    try {
      do {
        isDrainAgain = false
        if (await serialize(sendNext)) isDrainAgain = true
      } while (isDrainAgain)
    } finally {
      isDraining = false
    }
  }

  const drainInBackground = () => drain().catch((err: unknown) => log(`agy delivery: ${message(err)}`))

  /** Holds `text` and resolves once agy got it, its send failed, or its arrival went unconfirmed. */
  const deliver = async (_s: S, text: string, deliveryId: string): Promise<SendOutcome> => {
    if (isStopped) return { state: 'rejected', reason: LEFT_REASON }
    if (hc() === null) return { state: 'rejected', reason: 'hc was not found' }
    const outcome = new Promise<SendOutcome>(resolve => waiters.set(deliveryId, resolve))
    joining.add(deliveryId)
    let isEnded = false
    await update(x => {
      isEnded = x.endedAt !== null
      if (isEnded) return x
      const held = [...x.held.filter(h => h.deliveryId !== deliveryId), { text, deliveryId, waitsFor: 'turn' as const }]

      return { ...x, held }
    }).finally(() => joining.delete(deliveryId))
    if (isStopped) return outcome
    // The hooks may have ended the session after this message joined, while `onSaved` still counted it as joining.
    const isLeft = isEnded || ((await read()).endedAt !== null && !isInFlight(deliveryId))
    if (isLeft) left(deliveryId)
    else void drainInBackground()

    return outcome
  }

  /**
   * Takes a state the hooks saved: settles the message waiting to arrive, refuses the waiting messages the state no
   * longer holds, as after the session ended, and sends the next one it frees. A session's end aborts the send in
   * flight, and the message waiting to arrive reads refused.
   */
  const onSaved = (s: S): Promise<void> => {
    if (isStopped) return Promise.resolve()
    noteIdle(s)
    if (s.endedAt !== null || s.held.length === 0) {
      cancelRetry()
      sawDraft = false
      unrecognizedSince = null
    }
    if (s.endedAt !== null) {
      unwatchAll?.()
      unwatchAll = null
    } else {
      unwatchAll ??=
        watchLocks?.(id => {
          if (id === null) {
            unwatchAll?.()
            unwatchAll = null
          }
          void drainInBackground()
        }) ?? null
    }
    if (arriving && isArrived(s, arriving.deliveryId) && s.endedAt === null) {
      clearTimeout(arriving.timer)
      settle(arriving.deliveryId, { state: 'accepted', queuedId: null })
      arriving = null
    }
    if (s.endedAt !== null) {
      sending?.abort.abort()
      if (arriving) {
        clearTimeout(arriving.timer)
        left(arriving.deliveryId)
        arriving = null
      }
    }
    const isHeld = (id: string) => s.held.some(h => h.deliveryId === id)
    const dropped = [...waiters.keys()].filter(id => !isInFlight(id) && !isHeld(id))
    for (const id of dropped) left(id)

    return drain()
  }

  /**
   * Stops delivering, as when agy exits: aborts the send in flight and the arrival wait, and settles nothing, since the
   * session's end refuses every message agy has not read.
   */
  const stop = () => {
    isStopped = true
    cancelRetry()
    unwatchAll?.()
    sending?.abort.abort()
    if (arriving) clearTimeout(arriving.timer)
    arriving = null
  }

  return { deliver, onSaved, stop }
}
