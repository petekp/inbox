import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withFailure } from '../../core/view/press-reducer'
import type { Session } from '../../types'

const SEND_TIMEOUT_MS = 10_000

/** `hc send`'s exit when the terminal has a dialog open: typing would answer it, so it typed nothing. */
export const HC_BLOCKED_EXIT = 9

/** A message held back from agy: until the running turn ends, or until the open dialog closes. */
export type HeldMessage = { text: string; deliveryId: string; waitsFor: 'turn' | 'dialog' }

type Holding = Session & { held: HeldMessage[] }

type SendResult = { kind: 'sent' } | { kind: 'blocked' } | { kind: 'failed'; outcome: SendOutcome }

/**
 * Delivers press messages to agy by typing them into the session's own Herdr terminal with `hc send`, which pastes
 * the exact text and presses Enter. Plain `hc send` types while agy is idle, done or working, and refuses a terminal
 * with a dialog open. `--if idle` would refuse agy's `done`, which agy reports after every turn, and `--force` would
 * answer the dialog, so neither is passed.
 */
export function agyDelivery<S extends Holding>({
  run,
  hc,
  terminal,
  read,
  update,
  now,
}: {
  run: Run
  hc: string
  terminal: string
  read(): Promise<S>
  update(change: (s: S) => S): Promise<S>
  now(): number
}) {
  const send = async (text: string): Promise<SendResult> => {
    const r = await run([hc, 'send', terminal, text], { cwd: '/', timeoutMs: SEND_TIMEOUT_MS }).catch(() => null)
    if (r?.code === 0) return { kind: 'sent' }
    if (r?.code === HC_BLOCKED_EXIT) return { kind: 'blocked' }
    if (r === null || r.code === UNSTARTABLE_CODE)
      return { kind: 'failed', outcome: { state: 'rejected', reason: `${hc} could not start` } }
    if (r.code === TIMED_OUT_CODE)
      return { kind: 'failed', outcome: { state: 'unconfirmed', reason: 'hc send timed out' } }
    const why = r.stderr.trim() || r.stdout.trim()

    return {
      kind: 'failed',
      outcome: { state: 'rejected', reason: `hc send exited ${r.code}${why ? `: ${why}` : ''}` },
    }
  }
  const hold = async (message: HeldMessage): Promise<SendOutcome> => {
    await update(s => ({ ...s, held: [...s.held.filter(h => h.deliveryId !== message.deliveryId), message] }))

    return { state: 'accepted', queuedId: message.deliveryId }
  }

  /** Sends `text` now, or holds it while the turn runs or a dialog is open. */
  const deliver = async (s: S, text: string, deliveryId: string): Promise<SendOutcome> => {
    if (s.presence.isTurnRunning || s.held.length > 0) return hold({ text, deliveryId, waitsFor: 'turn' })
    const r = await send(text)
    if (r.kind === 'sent') return { state: 'accepted', queuedId: null }
    if (r.kind === 'blocked') return hold({ text, deliveryId, waitsFor: 'dialog' })

    return r.outcome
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
    const r = await send(first.text)
    if (r.kind === 'blocked') {
      await update(x => ({
        ...x,
        held: x.held.map(h => (h.deliveryId === first.deliveryId ? { ...h, waitsFor: 'dialog' } : h)),
      }))
      return null
    }
    const outcome: SendOutcome = r.kind === 'sent' ? { state: 'accepted', queuedId: null } : r.outcome
    await update(x => {
      const rest = x.held.filter(h => h.deliveryId !== first.deliveryId)
      if (outcome.state !== 'rejected') return { ...x, held: rest }
      const row = x.sent.find(sent => sent.deliveryId === first.deliveryId)?.row ?? null
      const lastActions =
        row === null ? x.lastActions : withFailure(x.lastActions, [row], now(), outcome.reason, first.deliveryId)

      return { ...x, held: rest, lastActions, sent: x.sent.filter(sent => sent.deliveryId !== first.deliveryId) }
    })

    return outcome
  }

  return { deliver, releaseHeld }
}
