import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withFailure } from '../../core/view/press-reducer'
import type { Session } from '../../types'

/** How long a delivery waits for `hc send` before it reports the message queued and lets the send run on. */
const SEND_WAIT_MS = 5000

/** `hc send`'s exit when the terminal has a dialog open: typing would answer it, so it typed nothing. */
export const HC_BLOCKED_EXIT = 9

/** A message held back from agy: until the running turn ends, or until the open dialog closes. */
export type HeldMessage = { text: string; deliveryId: string; waitsFor: 'turn' | 'dialog' }

type Holding = Session & { held: HeldMessage[] }

/** Starts a command and resolves when it exits, however long that takes. */
type Exec = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

type SendResult = { kind: 'sent' } | { kind: 'blocked' } | { kind: 'failed'; reason: string } | { kind: 'sending' }

/**
 * Delivers press messages to agy by typing them into the session's own Herdr terminal with `hc send`, which pastes
 * the exact text and presses Enter. Plain `hc send` types while agy is idle, done or working, and refuses a terminal
 * with a dialog open. `--if idle` would refuse agy's `done`, which agy reports after every turn, and `--force` would
 * answer the dialog, so neither is passed. `hc send` waits while the person has an unfinished draft in the prompt, so it
 * runs with no time limit: a send still running after `waitMs` reads queued, and its exit settles the row later.
 */
export function agyDelivery<S extends Holding>({
  exec,
  hc,
  terminal,
  read,
  update,
  waitMs = SEND_WAIT_MS,
}: {
  exec: Exec
  hc: string
  terminal: string
  read(): Promise<S>
  update(change: (s: S) => S): Promise<S>
  waitMs?: number
}) {
  const holdForDialog = (x: S, message: HeldMessage): S => ({
    ...x,
    held: [{ ...message, waitsFor: 'dialog' }, ...x.held.filter(h => h.deliveryId !== message.deliveryId)],
  })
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
  const settleLate = async (message: HeldMessage, r: SendResult) => {
    if (r.kind === 'blocked') await update(x => holdForDialog(x, message))
    if (r.kind === 'failed') await update(x => failRow(x, message.deliveryId, r.reason))
  }
  const send = async (message: HeldMessage): Promise<SendResult> => {
    const done = exec([hc, 'send', terminal, message.text]).then(readExit, (): SendResult => ({
      kind: 'failed',
      reason: `${hc} could not start`,
    }))
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), waitMs)
    })
    const first = await Promise.race([done, waited])
    clearTimeout(timer)
    if (first !== null) return first
    void done.then(r => settleLate(message, r))

    return { kind: 'sending' }
  }
  const hold = async (message: HeldMessage): Promise<SendOutcome> => {
    await update(s => ({ ...s, held: [...s.held.filter(h => h.deliveryId !== message.deliveryId), message] }))

    return { state: 'accepted', queuedId: message.deliveryId }
  }

  /** Sends `text` now, or holds it while the turn runs or a dialog is open. */
  const deliver = async (s: S, text: string, deliveryId: string): Promise<SendOutcome> => {
    const message: HeldMessage = { text, deliveryId, waitsFor: 'turn' }
    if (s.presence.isTurnRunning || s.held.length > 0) return hold(message)
    const r = await send(message)
    if (r.kind === 'sent') return { state: 'accepted', queuedId: null }
    if (r.kind === 'sending') return { state: 'accepted', queuedId: deliveryId }
    if (r.kind === 'blocked') return hold({ ...message, waitsFor: 'dialog' })

    return { state: 'rejected', reason: r.reason }
  }

  /**
   * Sends the oldest held message once no turn runs. One goes per call: the message starts a turn, and the next waits
   * for that turn's end. A refused message leaves the queue and marks its row failed. Returns the outcome, or null when
   * nothing was sent.
   */
  const releaseHeld = async (): Promise<SendOutcome | null> => {
    const s = await read()
    const first = s.held[0]
    if (!first || s.presence.isTurnRunning) return null
    const r = await send(first)
    if (r.kind === 'blocked') {
      await update(x => holdForDialog(x, first))
      return null
    }
    await update(x => {
      const rest = { ...x, held: x.held.filter(h => h.deliveryId !== first.deliveryId) }
      return r.kind === 'failed' ? failRow(rest, first.deliveryId, r.reason) : rest
    })
    if (r.kind === 'failed') return { state: 'rejected', reason: r.reason }

    return { state: 'accepted', queuedId: r.kind === 'sending' ? first.deliveryId : null }
  }

  return { deliver, releaseHeld }
}
