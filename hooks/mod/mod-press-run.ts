import type { Timer, UiPressArgument } from 'claude-code'

import { startPress, wakeAfterSettle as wakeSessionAfterSettle } from '../../core/runtime/host-press'
import { endUndoneActs, endUnsentActs, notePress, noteUndoRelease } from './mod-consent'
import { runDemoPress } from './mod-demo'
import { drawnState } from './mod-drawn'
import { keepUndoVisible } from './mod-pane-scroll'
import type { Mod } from './mod-ports'
import { currentOwner, isCurrent, type Owner } from './mod-sessions'
import { cancelUndoScroll, mod, paneState, sessionState, suspendUndoReveal } from './mod-state'
import { isPrPress, pressRowId, type PrPress } from '../../core/view/pr-press'
import { prUndoBlockAfter } from '../../core/view/pr-views'
import type { RowPress } from '../../core/domain/presses'
import type { Precondition } from '../../core/domain/preconditions'
import { isDoneNoticeDue } from '../../core/view/press-reducer'
import { allRows } from '../../core/view/rows'
import { type Holds, SETTLED_MS } from '../../core/view/timing'
import type { SettledOutcome } from '../../core/view/ui-controller-types'

type PressRunCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'hostOf'
  | 'fetchPrs'
>

/** Runs the press the controller sent as `pressId`, then tells it how the press ended, with why when it threw. */
export async function runPress(
  m: PressRunCalls,
  pressId: number,
  p: RowPress | PrPress,
  holds: Holds,
  surface?: UiPressArgument['surface'],
  when: Precondition[] = [],
) {
  const owner = currentOwner()
  const outcome = await pressOutcome(m, pressId, p, holds, surface, when).catch((err: unknown): SettledOutcome => {
    endUnsentActs(pressId, pressRowId(p))
    return { error: errorText(err), note: null, isUnconfirmed: false }
  })
  if (isCurrent(owner)) await m.sendUi(['read', { type: 'press-settled', pressId, outcome }], surface)
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function pressOutcome(
  m: PressRunCalls,
  pressId: number,
  p: RowPress | PrPress,
  holds: Holds,
  surface: UiPressArgument['surface'] | undefined,
  when: Precondition[],
): Promise<SettledOutcome> {
  const owner = currentOwner()
  const mayStayOnRow = isPrPress(p)
    ? ['pr-open', 'pr-refresh', 'thread-open', 'log', 'check-rerun'].includes(p.action)
    : p.action === 'step' || p.action === 'previews'
  const undoRevision = mayStayOnRow ? suspendUndoReveal() : cancelUndoScroll()
  const now = await m.clock.now()
  const isDemo = (await m.atoms.demo.read()) !== null
  if (!isCurrent(owner)) throw new Error('the conversation changed first')
  const started = isDemo ? null : await startPress(m.hostOf(owner, surface), p, false, holds, undefined, when)
  const isRowUndo = !isPrPress(p) && p.action === 'undo'
  if (started?.pressedAt !== undefined && !isRowUndo)
    notePress(pressId, pressRowId(p), started.pressedAt, started.deliveryId ?? null)
  if (started?.effects && isRowUndo) endUndoneActs(pressRowId(p))
  const demo = isDemo ? await runDemoPress(m, pressId, p, holds, now) : null
  const effects = started?.effects ?? (demo?.hasEffects ? [] : null)
  if (effects) {
    if (mayStayOnRow && effects.some(effect => effect.kind === 'send')) cancelUndoScroll()
    const undoKey = await undoKeyAfterPress(m, p, surface)
    if (undoKey !== null && undoRevision === paneState.undoScrollRevision)
      await keepUndoVisible(m, undoKey, pressRowId(p), now, undoRevision)
  }
  if (started?.effects && isRowUndo) noteUndoRelease(pressId, true)
  const outcome = started ? await started.finish().finally(() => noteUndoRelease(pressId, false)) : null
  // A send that went took its act as it went, so only a message held for its Cancel keeps the act open.
  const isMessageHeld = outcome ? outcome.wakesAfterSettle : (effects ?? []).some(effect => effect.kind === 'send')
  if (!isMessageHeld) endUnsentActs(pressId, pressRowId(p))
  if (outcome?.wakesAfterSettle) scheduleSendWake(m, owner)
  if (outcome?.isRowFailed) void m.publishStatus()

  return outcome
    ? {
        error: outcome.error,
        note: outcome.note,
        isUnconfirmed: outcome.isUnconfirmed,
        isRowFailed: outcome.isRowFailed,
      }
    : (demo?.outcome ?? { error: null, note: 'stale', isUnconfirmed: false })
}

async function undoKeyAfterPress(
  m: PressRunCalls,
  p: RowPress | PrPress,
  surface?: UiPressArgument['surface'],
): Promise<string | null> {
  if (surface !== 'terminal' || !paneState.isInlineTerminalPane) return null
  const { view } = await drawnState(m)
  if (isPrPress(p)) {
    const block = prUndoBlockAfter(view.prs.drawn, p)
    return block ? `undo-${block}` : null
  }
  const row = allRows(view).find(r => r.id === p.id)
  return row?.state.is === 'settled' && row.actions.some(a => a.press.action === 'undo')
    ? `undo-${pressRowId(p)}`
    : null
}

const HELD_RECHECK_MS = 100

let sendWake: { timer: Timer; owner: Owner; at: number } | null = null

export function cancelSendWake() {
  sendWake?.timer.cancel()
  sendWake = null
}

export function scheduleSendWake(m: PressRunCalls, owner: Owner) {
  void m.clock
    .now()
    .then(now => wakeAt(m, owner, now, now + SETTLED_MS))
    .catch(() => undefined)
}

function wakeAt(m: PressRunCalls, owner: Owner, now: number, at: number, previousDue = Infinity) {
  if (!mod.isOn || !isCurrent(owner)) return
  if (sendWake?.owner === owner && sendWake.at <= at) return
  cancelSendWake()
  const timer = m.clock.after(at - now, () => {
    if (sendWake?.timer !== timer) return
    sendWake = null
    if (mod.isOn && isCurrent(owner)) void wakeForHeldSends(m, previousDue).catch(() => undefined)
  })
  sendWake = { timer, owner, at }
}

/**
 * Sends the messages held for Cancel, and tells Claude about rows closed with Done, once their settle window has
 * passed. Inside a prompt.submit hook it sends nothing, and the turn's end wakes it.
 */
export async function wakeAfterSettle(m: PressRunCalls) {
  if (sessionState.promptHooksRunning > 0) return
  await wakeSessionAfterSettle(m.hostOf(currentOwner()))
}

/**
 * Sends the held messages that are due, and wakes again when the next one falls due. A load or a pane opening calls
 * it, since the timer a press started does not survive a reload. A held answer waits for the others, so a message can
 * stay held after its own time.
 */
export async function wakeForHeldSends(m: PressRunCalls, previousDue = Infinity) {
  if (!mod.isOn) return
  const owner = currentOwner()
  const host = m.hostOf(owner)
  const [session, now] = await Promise.all([host.read(), m.clock.now()])
  if (!mod.isOn || !isCurrent(owner)) return

  let next = Infinity
  let due = 0
  for (const { delivery } of Object.values(session.lastActions)) {
    if (delivery?.state !== 'held') continue
    if (delivery.until > now) next = Math.min(next, delivery.until)
    else due++
  }
  const { ledger } = session
  for (const row of ledger.closed)
    if (isDoneNoticeDue(row, ledger.turn) && row.at + SETTLED_MS > now) next = Math.min(next, row.at + SETTLED_MS)

  // Claude can hold the first submit until a turn ends. Arm the next deadline before waiting for that submit.
  const recheck = due > 1 && due < previousDue && now + HELD_RECHECK_MS < next
  if (recheck) wakeAt(m, owner, now, now + HELD_RECHECK_MS, due)
  else if (next < Infinity) wakeAt(m, owner, now, next)
  if (sessionState.promptHooksRunning === 0) await wakeSessionAfterSettle(host, session)
}
