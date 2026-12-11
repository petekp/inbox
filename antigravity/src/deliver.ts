import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import { saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { attemptCommands } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { refuseDoneNotification, reopenOnFailure, withFailure } from '../../core/view/press-reducer'
import type { LastAction, Session } from '../../types'

/** How long a sent message may wait for its prompt to reach agy's hooks before its delivery reads unconfirmed. */
const ARRIVAL_WAIT_MS = 60_000

/** `hc send`'s exit when the terminal has a dialog open: typing would answer it, so it typed nothing. */
export const HC_BLOCKED_EXIT = 9

export const LEFT_REASON = 'left the conversation before the agent read it'
const RESTARTED_REASON = 'the inbox restarted before agy was free to read it'

/**
 * A message held back from agy: until the running turn ends, or until the open dialog closes. `blockedAt` is when
 * `hc send` last found a dialog open, so the message waits for a newer terminal status.
 */
export type HeldMessage = { text: string; deliveryId: string; waitsFor: 'turn' | 'dialog'; blockedAt?: number }

type TerminalReading = { status: { reading: { state: string }; changedAt: number | null } } | null

type Holding = Session & { held: HeldMessage[]; openDialog: unknown; terminal: TerminalReading; endedAt: number | null }

/** Starts a command and resolves when it exits, however long that takes. */
type Exec = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

type SendResult = { kind: 'sent' } | { kind: 'blocked' } | { kind: 'failed'; reason: string }

function pendingDeliveryId(last: LastAction | undefined): string | undefined {
  const delivery = last?.delivery
  const isPending = delivery?.state === 'queued' || delivery?.state === 'unconfirmed'

  return isPending ? delivery.id : undefined
}

/**
 * Refuses the held messages `deliveryIds` as a refused send does: their rows read Not sent with `reason`, an answer
 * they carried reopens its question, and Done rows they woke wake again. For messages no press waits on, as after the
 * session ended or the inbox restarted.
 */
export function refusedHeld<S extends Holding>(s: S, deliveryIds: readonly string[], reason: string): S {
  const refused = new Set(deliveryIds)
  if (!s.held.some(h => refused.has(h.deliveryId))) return s
  let { lastActions, ledger } = s
  for (const deliveryId of refused) {
    const sentRows = s.sent.flatMap(x => (x.deliveryId === deliveryId && x.row !== null ? [x.row] : []))
    const pendingRows = Object.keys(lastActions).filter(id => pendingDeliveryId(lastActions[id]) === deliveryId)
    const rows = [...new Set([...pendingRows, ...sentRows])]
    for (const id of rows) {
      const last = lastActions[id]
      if (!last) continue
      lastActions = withFailure(lastActions, [id], last.at, reason, pendingDeliveryId(last))
      if (last.kind === 'mark') ledger = reopenOnFailure(ledger, id, last.at)
    }
    const woken = ledger.closed.filter(c => c.doneNotification?.id === deliveryId && !rows.includes(c.id))
    lastActions = woken.reduce((actions, c) => {
      const last = actions[c.id]
      return last ? withFailure(actions, [c.id], last.at, reason, pendingDeliveryId(last)) : actions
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
  for (const id of deliveryIds) await saveDeliveryOutcome(commands, attemptCommands(before, id, outcome), id, outcome)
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
 * runs with no time limit.
 *
 * Every message joins the held list, and one send runs at a time. The oldest goes once no turn runs, no dialog is open
 * and no sent message waits to arrive. A delivery resolves once its prompt reached agy's hooks, which drop its sent
 * record, or once its send failed, or as unconfirmed after `arrivalWaitMs`, and the press that waits on it settles its
 * rows and commands. A held message no press in this process waits on is refused through `refuse`, which settles them.
 * `onSaved` takes each state the hooks save, so it sees the arrival, the turn's end and the session's end.
 */
export function agyDelivery<S extends Holding>({
  exec,
  hc,
  terminal,
  now,
  read,
  update,
  refuse,
  arrivalWaitMs = ARRIVAL_WAIT_MS,
}: {
  exec: Exec
  hc: string
  terminal: string
  now: () => number
  read(): Promise<S>
  update(change: (s: S) => S): Promise<S>
  refuse(deliveryIds: string[], reason: string): Promise<void>
  arrivalWaitMs?: number
}) {
  const waiters = new Map<string, (outcome: SendOutcome) => void>()
  let isDraining = false
  let isDrainAgain = false
  let sending: string | null = null
  const joining = new Set<string>()
  let arriving: { deliveryId: string; timer: ReturnType<typeof setTimeout> } | null = null

  const settle = (deliveryId: string, outcome: SendOutcome) => {
    waiters.get(deliveryId)?.(outcome)
    waiters.delete(deliveryId)
  }
  const readExit = (r: { code: number; stdout: string; stderr: string }): SendResult => {
    if (r.code === 0) return { kind: 'sent' }
    if (r.code === HC_BLOCKED_EXIT) return { kind: 'blocked' }
    if (r.code === UNSTARTABLE_CODE) return { kind: 'failed', reason: `${hc} could not start` }
    const why = r.stderr.trim() || r.stdout.trim()

    return { kind: 'failed', reason: `hc send exited ${r.code}${why ? `: ${why}` : ''}` }
  }
  const isArrived = (s: S, deliveryId: string) => !s.sent.some(sent => sent.deliveryId === deliveryId)

  /** Sends the oldest held message when nothing holds it back. Resolves true when the next one may go at once. */
  const sendNext = async (): Promise<boolean> => {
    if (arriving) return false
    const s = await read()
    if (s.endedAt !== null) return false
    const first = s.held[0]
    if (!first) return false
    if (!waiters.has(first.deliveryId)) {
      await refuse([first.deliveryId], RESTARTED_REASON)
      return true
    }
    if (s.presence.isTurnRunning || s.openDialog || isStillBlocked(first, s.terminal)) return false
    sending = first.deliveryId
    const r = await exec([hc, 'send', terminal, first.text])
      .then(readExit, (): SendResult => ({ kind: 'failed', reason: `${hc} could not start` }))
      .finally(() => {
        sending = null
      })
    if (r.kind === 'blocked') {
      const blockedAt = now()
      await update(x => ({
        ...x,
        held: x.held.map(h =>
          h.deliveryId === first.deliveryId ? { ...h, waitsFor: 'dialog' as const, blockedAt } : h,
        ),
      }))
      return false
    }
    const next = await update(x => ({ ...x, held: x.held.filter(h => h.deliveryId !== first.deliveryId) }))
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
      void drain()
    }, arrivalWaitMs)
    timer.unref?.()
    arriving = { deliveryId: first.deliveryId, timer }

    return false
  }

  /** Runs one `sendNext` at a time. A call while one runs makes that one look again when it ends. */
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

  /** Holds `text` and resolves once agy got it, its send failed, or its arrival went unconfirmed. */
  const deliver = async (_s: S, text: string, deliveryId: string): Promise<SendOutcome> => {
    const outcome = new Promise<SendOutcome>(resolve => waiters.set(deliveryId, resolve))
    joining.add(deliveryId)
    await update(x => ({
      ...x,
      held: [...x.held.filter(h => h.deliveryId !== deliveryId), { text, deliveryId, waitsFor: 'turn' as const }],
    })).finally(() => joining.delete(deliveryId))
    const current = await read()
    const isDropped = current.endedAt !== null || !current.held.some(h => h.deliveryId === deliveryId)
    if (isDropped) {
      if (current.endedAt !== null) await update(x => ({ ...x, held: x.held.filter(h => h.deliveryId !== deliveryId) }))
      settle(deliveryId, { state: 'rejected', reason: LEFT_REASON })
    }
    void drain()

    return outcome
  }

  /**
   * Takes a state the hooks saved: settles the message waiting to arrive, refuses the waiting messages the state no
   * longer holds, as after the session ended, and sends the next one it frees.
   */
  const onSaved = (s: S): Promise<void> => {
    if (arriving && isArrived(s, arriving.deliveryId)) {
      clearTimeout(arriving.timer)
      settle(arriving.deliveryId, { state: 'accepted', queuedId: null })
      arriving = null
    }
    const isHeld = (id: string) => s.held.some(h => h.deliveryId === id)
    const isInFlight = (id: string) => id === sending || id === arriving?.deliveryId || joining.has(id)
    const dropped = [...waiters.keys()].filter(id => !isInFlight(id) && !isHeld(id))
    for (const id of dropped) settle(id, { state: 'rejected', reason: LEFT_REASON })

    return drain()
  }

  /** Stops the arrival timer, as when the server stops. The message it waited for reads unconfirmed. */
  const stop = () => {
    if (!arriving) return
    clearTimeout(arriving.timer)
    settle(arriving.deliveryId, { state: 'unconfirmed', reason: 'the inbox stopped before agy showed the message' })
    arriving = null
  }

  return { deliver, onSaved, stop }
}

/** Throws when a message cannot be typed into agy, before a press saves a sent record. */
export function prepareDelivery(terminal: string | null, hc: string | null): void {
  if (!terminal) throw new Error('agy runs outside a Herdr terminal')
  if (!hc) throw new Error('hc was not found')
}
