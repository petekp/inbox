import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withFailure } from '../../core/view/press-reducer'
import type { Session } from '../../types'

/** How long a sent message may wait for its prompt to reach agy's hooks before its delivery reads unconfirmed. */
export const ARRIVAL_WAIT_MS = 60_000

/** `hc send`'s exit when the terminal has a dialog open: typing would answer it, so it typed nothing. */
export const HC_BLOCKED_EXIT = 9

/** A message held back from agy: until the running turn ends, or until the open dialog closes. */
export type HeldMessage = { text: string; deliveryId: string; waitsFor: 'turn' | 'dialog' }

type Holding = Session & { held: HeldMessage[]; openDialog: unknown }

/** Starts a command and resolves when it exits, however long that takes. */
type Exec = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

type SendResult = { kind: 'sent' } | { kind: 'blocked' } | { kind: 'failed'; reason: string }

/**
 * Delivers press messages to agy by typing them into the session's own Herdr terminal with `hc send`, which pastes
 * the exact text and presses Enter. Plain `hc send` types while agy is idle, done or working, and refuses a terminal
 * with a dialog open. `--if idle` would refuse agy's `done`, which agy reports after every turn, and `--force` would
 * answer the dialog, so neither is passed. `hc send` waits while the person has an unfinished draft in the prompt, so it
 * runs with no time limit.
 *
 * Every message joins the held list, and one send runs at a time. The oldest goes once no turn runs, no dialog is open
 * and no sent message waits to arrive. A delivery resolves once its prompt reached agy's hooks, which drop its sent
 * record, or once its send failed, or as unconfirmed after `arrivalWaitMs`. `onSaved` takes each state the hooks
 * save, so it sees the arrival and the turn's end.
 */
export function agyDelivery<S extends Holding>({
  exec,
  hc,
  terminal,
  read,
  update,
  arrivalWaitMs = ARRIVAL_WAIT_MS,
}: {
  exec: Exec
  hc: string
  terminal: string
  read(): Promise<S>
  update(change: (s: S) => S): Promise<S>
  arrivalWaitMs?: number
}) {
  const waiters = new Map<string, (outcome: SendOutcome) => void>()
  let isDraining = false
  let isDrainAgain = false
  let arriving: { deliveryId: string; timer: ReturnType<typeof setTimeout> } | null = null

  const settle = (deliveryId: string, outcome: SendOutcome) => {
    waiters.get(deliveryId)?.(outcome)
    waiters.delete(deliveryId)
  }
  const failRow = (x: S, deliveryId: string, reason: string): S => {
    const row = x.sent.find(sent => sent.deliveryId === deliveryId)?.row ?? null
    const last = row === null ? undefined : x.lastActions[row]
    const lastActions =
      row === null || last === undefined
        ? x.lastActions
        : withFailure(x.lastActions, [row], last.at, reason, deliveryId)

    return { ...x, lastActions, sent: x.sent.filter(sent => sent.deliveryId !== deliveryId) }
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
    const first = s.held[0]
    if (!first || s.presence.isTurnRunning || s.openDialog) return false
    const r = await exec([hc, 'send', terminal, first.text]).then(readExit, (): SendResult => ({
      kind: 'failed',
      reason: `${hc} could not start`,
    }))
    if (r.kind === 'blocked') {
      await update(x => ({
        ...x,
        held: x.held.map(h => (h.deliveryId === first.deliveryId ? { ...h, waitsFor: 'dialog' as const } : h)),
      }))
      return false
    }
    const next = await update(x => {
      const rest = { ...x, held: x.held.filter(h => h.deliveryId !== first.deliveryId) }
      return r.kind === 'failed' ? failRow(rest, first.deliveryId, r.reason) : rest
    })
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
    await update(x => ({
      ...x,
      held: [...x.held.filter(h => h.deliveryId !== deliveryId), { text, deliveryId, waitsFor: 'turn' }],
    }))
    void drain()

    return outcome
  }

  /** Takes a state the hooks saved: settles the message waiting to arrive, and sends the next one it frees. */
  const onSaved = (s: S): Promise<void> => {
    if (arriving && isArrived(s, arriving.deliveryId)) {
      clearTimeout(arriving.timer)
      settle(arriving.deliveryId, { state: 'accepted', queuedId: null })
      arriving = null
    }

    return drain()
  }

  return { deliver, onSaved }
}

/** Throws when a message cannot be typed into agy, before a press saves a sent record. */
export function prepareDelivery(terminal: string | null, hc: string | null): void {
  if (!terminal) throw new Error('agy runs outside a Herdr terminal')
  if (!hc) throw new Error('hc was not found')
}
