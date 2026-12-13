import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import { saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { refuseDoneNotification, reopenOnFailure, withFailure } from '../../core/view/press-reducer'
import type { LastAction, Session } from '../../types'

/** How long a sent message may wait for its prompt to reach agy's hooks before its delivery reads unconfirmed. */
const ARRIVAL_WAIT_MS = 60_000

/**
 * How long after agy goes idle from a reply the server waits before reading which conversation it holds. `/clear`
 * makes that change at Enter and opens the new conversation's lock about 50 ms later.
 */
const LOCK_SETTLE_MS = 500

/**
 * How long one `hc send` may wait on the person's draft before the server stops it and starts another. Herdr types
 * after a draft left alone for its `draft_wait`, 60 s by default, and sends the two as one message. Stopping `hc send`
 * before then types nothing.
 */
const DRAFT_RETRY_MS = 15_000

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

/** Which conversation a message typed now would join: the session's own, another one, or one the server cannot read. */
type Joins = 'session' | 'other' | 'unknown'

function joinedConversation(open: readonly string[] | null, sessionId: string): Joins {
  if (open === null || open.length === 0) return 'unknown'

  return open.includes(sessionId) ? 'session' : 'other'
}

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
 * Delivers press messages to agy by typing them into the session's own Herdr terminal with `hc send`, which pastes
 * the exact text and presses Enter. Plain `hc send` types while agy is idle, done or working, and refuses a terminal
 * with a dialog open. `--if idle` would refuse agy's `done`, which agy reports after every turn, and `--force` would
 * answer the dialog, so neither is passed. `hc send` waits while the person has an unfinished draft in the prompt, so it
 * runs with no time limit, and is aborted when the session ends. `exec` runs one send at a time for the whole process,
 * so two sessions of one agy never type at once.
 *
 * Every message joins the held list. The oldest goes once no turn runs, no dialog is open, no sent message waits to
 * arrive, and agy shows the session's conversation. `conversations` reads the conversations agy holds open: a message
 * waits while agy holds another one, as after `/clear`, and goes while agy holds the session's, as after the person
 * types a draft and clears it. When they cannot be read, a message waits while the terminal's status leaves the
 * conversation unknown, and so they do when no lock watch runs. After agy goes idle from a reply, the read waits
 * `lockSettleMs` for `/clear` to open its lock. `hc send` waits while the person has a draft, so a lock agy creates
 * meanwhile cancels the send, as when the draft was `/clear`, and so does `draftRetryMs`, before Herdr would join the
 * message to the draft. The message stays held, and the next check of the conversation sends it again. A new lock also
 * wakes the held messages.
 *
 * A delivery resolves once its prompt reached agy's hooks, which drop its sent record, or once its send failed,
 * or as unconfirmed after `arrivalWaitMs`, and the press that waits on it settles its rows and commands. A held message
 * no press in this process waits on is refused through `refuse`, which settles them. When the session ends, the hooks
 * refuse its unread messages, and their presses settle as refused. `onSaved` takes each state the hooks save, so it
 * sees the arrival, the turn's end and the session's end.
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
  draftRetryMs = DRAFT_RETRY_MS,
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
  /** Calls back with the conversation id of each presence lock agy creates, until the returned stop; null if it can't. */
  watchLocks?: (changed: (conversationId: string) => void) => (() => void) | null
  arrivalWaitMs?: number
  lockSettleMs?: number
  draftRetryMs?: number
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
  let unknown: { since: number; seenAt: number } | null = null
  let unwatchAll: (() => void) | null = null
  /** How long to wait before reading which conversation agy holds, after it went idle from a reply. */
  const unknownSettleLeft = (s: S): number => {
    const since = s.conversationUnknownSince
    if (since === null) return 0
    if (unknown?.since !== since) unknown = { since, seenAt: Date.now() }

    return unknown.seenAt + lockSettleMs - Date.now()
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
    const isHeldBack = s.presence.isTurnRunning || s.openDialog || isStillBlocked(first, s.terminal)
    if (isHeldBack) return false
    const settleLeft = unknownSettleLeft(s)
    if (settleLeft > 0) {
      const timer = setTimeout(() => void drainInBackground(), settleLeft)
      timer.unref?.()
      return false
    }
    const send = { deliveryId: first.deliveryId, abort: new AbortController(), isRetried: false }
    const unwatch =
      watchLocks?.(id => {
        if (id === s.sessionId) return
        send.isRetried = true
        send.abort.abort()
      }) ?? null
    const open = conversations ? await conversations().catch(() => null) : null
    const joins = joinedConversation(open, s.sessionId)
    const isUnsure = joins === 'unknown' || unwatch === null
    const isOtherConversation = joins === 'other' || (isUnsure && s.conversationUnknownSince !== null)
    if (isStopped || isOtherConversation || send.isRetried) {
      unwatch?.()
      return !isStopped && !isOtherConversation
    }
    const statusBefore = s.terminal?.status.changedAt ?? 0
    sending = send
    const draftWait = setTimeout(() => {
      send.isRetried = true
      send.abort.abort()
    }, draftRetryMs)
    draftWait.unref?.()
    const r = await exec([program, 'send', terminal, first.text], send.abort.signal)
      .then(
        x => readExit(program, x),
        (): SendResult => ({ kind: 'failed', reason: `${program} could not start` }),
      )
      .finally(() => {
        sending = null
        clearTimeout(draftWait)
        unwatch?.()
      })
    if (isStopped) return false
    const isRetry = send.isRetried && r.kind !== 'sent' && (await read()).endedAt === null
    if (isRetry) return true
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
    if (r.kind === 'blocked') return false
    if (r.kind === 'failed') {
      settle(first.deliveryId, { state: 'rejected', reason: r.reason })
      return true
    }
    if (isArrived(next, first.deliveryId)) {
      settle(first.deliveryId, { state: 'accepted', queuedId: null })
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
    if (isDraining) {
      isDrainAgain = true
      return
    }
    isDraining = true
    try {
      do {
        isDrainAgain = false
        if (await sendNext()) isDrainAgain = true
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
    unknownSettleLeft(s)
    unwatchAll ??= watchLocks?.(() => void drainInBackground()) ?? null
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
    unwatchAll?.()
    sending?.abort.abort()
    if (arriving) clearTimeout(arriving.timer)
    arriving = null
  }

  return { deliver, onSaved, stop }
}
