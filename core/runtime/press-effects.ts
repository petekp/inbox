import type { LastAction, Ledger, LocalResult, Turns } from '../../types'
import { isAwaitingReply } from '../domain/last-actions'
import { pruneClosed } from '../domain/ledger-close'
import { withFailure, withUnconfirmed } from '../view/press-reducer'
import type { Effect } from '../view/press-reducer'
import { isHeldSend, withLasts } from '../view/pressed'
import type { Pressed } from './session-presses'
import type { RanPart } from '../remote/herdr-press-file'

export function finishedResult(pending: LocalResult, errors: (string | null)[], at: number): LocalResult {
  const parts = pending.parts.map((part, n) => ({ ...part, error: errors[n] ?? null }))

  return {
    state: parts.some(part => part.error !== null) ? 'failed' : 'done',
    parts,
    at,
    ...(pending.pressId ? { pressId: pending.pressId } : {}),
    ...(pending.action ? { action: pending.action } : {}),
  }
}

export function withResult(
  lastActions: Record<string, LastAction>,
  rowId: string,
  pendingAt: number,
  result: LocalResult,
): Record<string, LastAction> {
  const last = lastActions[rowId]
  if (last?.result?.state !== 'pending' || last.result.at !== pendingAt || last.result.pressId !== result.pressId)
    return lastActions

  return { ...lastActions, [rowId]: { ...last, result } }
}

export const NOT_RUN_BY_LOOK =
  'This press says the inbox you pressed in already ran it, which only an open or a copy can say. Nothing was sent. Press again.'

/** Whether a press on `s` did nothing, as a repeat of a press still out or a reply with no text. */
export const changesNothing = ({ effects, ledger, lasts, drop }: Pressed, s: { ledger: Ledger }): boolean =>
  effects.length === 0 && ledger === s.ledger && Object.keys(lasts).length === 0 && drop.length === 0

/**
 * Whether a look could have run all that a press on `s` did: it only opens and copies, or it did nothing, as a repeat
 * of a press still out. A press that holds a message for Cancel, or takes one back, did more.
 */
export function isRunByLook(
  { effects, ledger, lasts, drop }: Pressed,
  s: { ledger: Ledger; lastActions: Record<string, LastAction> },
): boolean {
  const holdsMessage = Object.entries(lasts).some(
    ([id, last]) => isHeldSend(last) && last.delivery !== s.lastActions[id]?.delivery,
  )
  if (holdsMessage) return false
  if (effects.length > 0) return effects.every(e => e.kind === 'open' || e.kind === 'copy')

  return changesNothing({ effects, ledger, lasts, drop }, s)
}

/** `lasts` with the row's pending result naming `ran`, the opens and copies a look ran for the press, when it names any. */
export function withRan(
  lasts: Record<string, LastAction>,
  rowId: string,
  ran: readonly RanPart[] | undefined,
): Record<string, LastAction> {
  const last = lasts[rowId]
  if (ran === undefined || ran.length === 0 || last?.result?.state !== 'pending') return lasts
  const parts = ran.map(part => ({ ...part, error: null }))

  return { ...lasts, [rowId]: { ...last, result: { ...last.result, parts } } }
}

const isSent = (r: Pressed) => r.effects.some(e => e.kind === 'send') || Object.values(r.lasts).some(isHeldSend)

/** What a demo press sent or holds: the rows it recorded a press on, when, and the turn its message started. */
export type DemoSent = { rows: string[]; at: number; turn: number }

/** `after` is the demo's turns after the press. Null when the press sent nothing. */
export function demoSent(r: Pressed, after: Turns): DemoSent | null {
  if (!isSent(r)) return null

  return {
    rows: Object.keys(r.lasts),
    at: Math.max(...Object.values(r.lasts).map(l => l.at)),
    turn: after.turnsStarted,
  }
}

/**
 * The demo's stand-in for the agent's reply to what a press sent. It applies the press's turn. Each other last action
 * that reply would answer moves to that turn, so a hand-off in the sample data keeps waiting. A press still held
 * reads as arrived.
 */
export function demoReplied(
  s: { lastActions: Record<string, LastAction>; turns: Turns },
  sent: DemoSent,
): { lastActions: Record<string, LastAction>; turns: Turns } {
  const turns = { ...s.turns, turnsApplied: Math.max(s.turns.turnsApplied, sent.turn) }
  const isAnsweredByReply = (id: string, last: LastAction) =>
    !sent.rows.includes(id) && isAwaitingReply(last, s.turns) && !isAwaitingReply(last, turns)
  const isReleased = (id: string, last: LastAction) => sent.rows.includes(id) && last.at === sent.at && isHeldSend(last)
  const lastActions = Object.fromEntries(
    Object.entries(s.lastActions).map(([id, last]) => {
      if (isReleased(id, last)) return [id, withoutDelivery(last)]

      return [id, isAnsweredByReply(id, last) ? { ...last, turnsStarted: turns.turnsApplied } : last]
    }),
  )

  return { lastActions, turns }
}

const withoutDelivery = ({ delivery: _unsent, ...last }: LastAction): LastAction => last

/**
 * The demo's state after a press: the press's ledger without records no reply holds, its last actions with no
 * delivery but a held one, which `demoReplied` releases, and a turn started when it sends. The row shows what a real
 * press shows, so its shape does not change when the press's own text goes.
 */
export function demoAfterPress(
  before: { lastActions: Record<string, LastAction>; turns: Turns },
  r: Pressed,
  held: ReadonlySet<string>,
): { ledger: Ledger; lastActions: Record<string, LastAction>; turns: Turns } {
  const lasts = Object.fromEntries(
    Object.entries(r.lasts).map(([id, pressed]) => {
      const l = isHeldSend(pressed) ? pressed : withoutDelivery(pressed)

      return [id, l.result?.state === 'pending' ? { ...l, result: finishedResult(l.result, [], l.result.at) } : l]
    }),
  )

  return {
    ledger: pruneClosed(r.ledger, held),
    lastActions: withLasts(before.lastActions, lasts, r.drop),
    turns: isSent(r) ? { ...before.turns, turnsStarted: before.turns.turnsStarted + 1 } : before.turns,
  }
}

export type EffectHost = {
  now(): Promise<number> | number
  /** Opens, copies, refreshes PRs or re-runs a workflow run. Returns why it could not, or null. */
  perform(e: Exclude<Effect, { kind: 'send' }>): Promise<string | null>
  send(
    e: Extract<Effect, { kind: 'send' }>,
    deliveryId: string,
  ): Promise<{ state: 'accepted' } | { state: 'rejected'; reason: string } | { state: 'unconfirmed'; reason: string }>
  deliveryId(): string
  saveLasts(change: (a: Record<string, LastAction>) => Record<string, LastAction>): Promise<Record<string, LastAction>>
  /** Opens row `id` again after the message of its press at `at` was refused, as `reopenedOnRefusal` says. */
  reopenRefused(id: string, at: number): Promise<void>
}

/**
 * When the press is a Local one, `pending` is the result it recorded on
 * `rowIds`, and the result of how they went replaces it on each. Returns that result, or null for a press with no
 * pending one.
 */
export async function runLocalEffects(
  host: EffectHost,
  effects: Effect[],
  rowIds: string[],
  pending: LocalResult | undefined,
): Promise<LocalResult | null> {
  const errors: (string | null)[] = []
  for (const e of effects)
    if (e.kind !== 'send') {
      try {
        errors.push(await host.perform(e))
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
  if (pending?.state !== 'pending') return null
  const result = finishedResult(pending, errors, await host.now())
  await host.saveLasts(a => rowIds.reduce((lasts, id) => withResult(lasts, id, pending.at, result), a))

  return result
}

/**
 * A rejected send marks its rows failed and reopens an answer it closed.
 */
export async function runSends(
  host: EffectHost,
  effects: Effect[],
  rowId: string,
  rows: string[],
  at: number,
): Promise<
  { state: 'rejected'; reason: string; isRowFailed: boolean } | { state: 'unconfirmed'; reason: string } | null
> {
  for (const e of effects) {
    if (e.kind !== 'send') continue
    const deliveryId = host.deliveryId()
    const outcome = await host.send(e, deliveryId)
    if (outcome.state === 'accepted') continue
    if (outcome.state === 'unconfirmed') {
      await host.saveLasts(a => withUnconfirmed(a, e.text, at, deliveryId))
      return outcome
    }
    const reason = outcome.reason
    const last = (await host.saveLasts(a => withFailure(a, rows, at, reason, deliveryId)))[rowId]
    const isRowFailed = last?.at === at && last.delivery?.state === 'failed' && last.delivery.id === deliveryId
    if (isRowFailed) await host.reopenRefused(rowId, at)

    return { state: 'rejected', reason, isRowFailed }
  }

  return null
}
