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

/** A pane press kept open for its message. `pressId` is the controller's id for it, once the press learns it. */
type OpenAct = { rowId: string; pressId: number | null; isTaken: boolean; end: () => void }

const openActs: OpenAct[] = []

/** The message each open press sends, by the press's id, with its row. */
const deliveries = new Map<number, { deliveryId: string; rowId: string }>()

/** Presses that sent no message before their act learned its press id. */
const unsentPresses = new Set<number>()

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
 * stays open until its own message went, it turned out to send none, the hold lifted or `CONSENT_WAIT_MS` passed, so
 * its message can carry the person's act. `run` calls `started` with the id of the row press it started, as soon as it
 * knows it, and gives whether it started one: one that started none, as a blank Send or a repeat the controller
 * dropped, ends once `run` returns.
 */
export async function pressSending(
  m: Pick<Mod, 'atoms' | 'clock'>,
  press: { kind: PressKind | undefined; rowId: string },
  run: (started: (pressId: number) => void) => Promise<boolean>,
) {
  const maySend = press.kind !== undefined && SENDING_KINDS.includes(press.kind)
  if (!maySend || !(await mayBeHeld(m, press.rowId))) return void (await run(() => {}))
  let end = () => {}
  const ended = new Promise<void>(resolve => {
    end = resolve
  })
  const act: OpenAct = { rowId: press.rowId, pressId: null, isTaken: false, end }
  openActs.push(act)
  try {
    const hasStartedPress = await run(pressId => {
      act.pressId = pressId
      if (unsentPresses.delete(pressId)) end()
    })
    if (hasStartedPress) await Promise.race([ended, m.clock.sleep(CONSENT_WAIT_MS)])
  } finally {
    openActs.splice(openActs.indexOf(act), 1)
    if (act.pressId !== null) deliveries.delete(act.pressId)
    if (openActs.length === 0) {
      deliveries.clear()
      unsentPresses.clear()
    }
  }
}

/** An open act that press `pressId` on row `rowId` may belong to: its own, or one that has not learned its id yet. */
const mayBeActOf = (a: OpenAct, pressId: number, rowId: string) =>
  a.pressId === pressId || (a.pressId === null && a.rowId === rowId)

/** Notes that press `pressId` on row `rowId` sends its message as the delivery `deliveryId`, at once or after its Undo. */
export function noteDelivery(pressId: number, rowId: string, deliveryId: string) {
  if (openActs.some(a => mayBeActOf(a, pressId, rowId))) deliveries.set(pressId, { deliveryId, rowId })
}

/**
 * The rows whose message is the delivery `deliveryId` in `s`: each row whose last press carries that delivery. A
 * message held for its Undo takes its id as it goes, on every row it carries.
 */
export function rowsOfDelivery(s: Session, deliveryId: string): string[] {
  return Object.entries(s.lastActions).flatMap(([id, last]) =>
    last.delivery && 'id' in last.delivery && last.delivery.id === deliveryId ? [id] : [],
  )
}

/**
 * The act of the open press whose message is the delivery `deliveryId`, which the mod sends now for `rows`. A press
 * that sent its message at once noted its delivery. A message held for its Undo takes the act of a press on one of its
 * rows that sent none at once. Call `settled` once Claude Code answered the message, which ends the press. A message
 * no pane press sent carries no act.
 */
export function takeConsent(
  deliveryId: string,
  rows: readonly string[],
): { words: string; settled: () => void } | null {
  const sent = [...deliveries].find(([, d]) => d.deliveryId === deliveryId)
  const isHeldPress = (a: OpenAct) => rows.includes(a.rowId) && a.pressId !== null && !deliveries.has(a.pressId)
  const act = sent
    ? (openActs.find(a => !a.isTaken && a.pressId === sent[0]) ??
      openActs.find(a => !a.isTaken && mayBeActOf(a, sent[0], sent[1].rowId)))
    : openActs.find(a => !a.isTaken && isHeldPress(a))
  if (!act) return null
  act.isTaken = true
  return { words: CONSENT_WORDS, settled: act.end }
}

/** Ends the open press `pressId` on row `rowId` once it sent no message and holds none. */
export function endUnsentActs(pressId: number, rowId: string) {
  deliveries.delete(pressId)
  const act = openActs.find(a => a.pressId === pressId)
  if (act) return void (act.isTaken || act.end())
  if (openActs.some(a => mayBeActOf(a, pressId, rowId))) unsentPresses.add(pressId)
}

/** Notes that Claude Code takes the mod's messages again, and ends every press kept open for its message. */
export function liftSendHold() {
  sessionState.isSendHeld = false
  for (const act of openActs) act.end()
}
