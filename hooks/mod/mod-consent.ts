import type { PressKind, Session } from '../../types'
import { STOPPED_REASON } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import type { Mod } from './mod-ports'
import { sessionState } from './mod-state'

/**
 * Claude Code takes a message through its hold after a stop when the message carries the person's act (`consent`):
 * their press or submit on one of the mod's own elements, made while that element's handler still runs. Each act backs
 * one message.
 */
const CONSENT_WORDS = 'Pressed a button or sent a reply in the inbox pane'

/** Longest a sending press stays open for its message: an answer waits out its Undo, under Claude Code's 10 s budget for a press. */
const CONSENT_WAIT_MS = SETTLED_MS + 2000

/** The kinds of press that may send a message to the agent, at once or once their Undo runs out. */
const SENDING_KINDS: readonly PressKind[] = ['talk', 'handoff', 'mark']

type OpenAct = { rowId: string; isTaken: boolean; end: () => void }

const openActs: OpenAct[] = []

/**
 * Whether Claude Code may hold the message a press on row `rowId` sends: the mod saw the stop, or Claude Code refused
 * the row's last message for it, as a mod that reloaded since knows only from the row. A press in a desktop `Client`
 * carries no act through the hold, so the pane draws that row's links as buttons meanwhile.
 */
export function maySendBeHeld(lastActions: Session['lastActions'], rowId: string): boolean {
  if (sessionState.isSendHeld) return true
  const delivery = lastActions[rowId]?.delivery
  return delivery?.state === 'failed' && delivery.reason === STOPPED_REASON
}

async function mayBeHeld(m: Pick<Mod, 'atoms'>, rowId: string): Promise<boolean> {
  return sessionState.isSendHeld || maySendBeHeld((await m.atoms.session.read()).lastActions, rowId)
}

/**
 * Runs a press of `kind` on row `rowId` in the pane. While Claude Code may hold its message, a press that may send
 * stays open until its message went, it turned out to send none, the hold lifted or `CONSENT_WAIT_MS` passed, so its
 * message can carry the person's act. `run` gives whether it started a row press: one that started none, as a blank
 * Send or a repeat the controller dropped, ends once `run` returns.
 */
export async function pressSending(
  m: Pick<Mod, 'atoms' | 'clock'>,
  press: { kind: PressKind | undefined; rowId: string },
  run: () => Promise<boolean>,
) {
  const maySend = press.kind !== undefined && SENDING_KINDS.includes(press.kind)
  if (!maySend || !(await mayBeHeld(m, press.rowId))) return void (await run())
  let end = () => {}
  const ended = new Promise<void>(resolve => {
    end = resolve
  })
  const act: OpenAct = { rowId: press.rowId, isTaken: false, end }
  openActs.push(act)
  try {
    const hasStartedPress = await run()
    if (hasStartedPress) await Promise.race([ended, m.clock.sleep(CONSENT_WAIT_MS)])
  } finally {
    openActs.splice(openActs.indexOf(act), 1)
  }
}

/** The rows whose message the delivery `deliveryId` carries, as the session saved them before the send. */
export function rowsOfDelivery(s: Session, deliveryId: string): string[] {
  const sentRows = s.sent.flatMap(sent => (sent.deliveryId === deliveryId && sent.row !== null ? [sent.row] : []))
  const heldRows = Object.entries(s.lastActions).flatMap(([id, last]) =>
    last.delivery && 'id' in last.delivery && last.delivery.id === deliveryId ? [id] : [],
  )

  return [...sentRows, ...heldRows]
}

/**
 * The act of an open press on one of `rows` that no message carries yet, for that rows' message the mod sends now.
 * Call `settled` once Claude Code answered the message, which ends the press.
 */
export function takeConsent(rows: readonly string[]): { words: string; settled: () => void } | null {
  const act = openActs.find(a => !a.isTaken && rows.includes(a.rowId))
  if (!act) return null
  act.isTaken = true
  return { words: CONSENT_WORDS, settled: act.end }
}

/** Ends the open presses on row `rowId` once its press sent no message and holds none. */
export function endUnsentActs(rowId: string) {
  for (const act of openActs) if (act.rowId === rowId && !act.isTaken) act.end()
}

/** Notes that Claude Code takes the mod's messages again, and ends every press kept open for its message. */
export function liftSendHold() {
  sessionState.isSendHeld = false
  for (const act of openActs) act.end()
}
