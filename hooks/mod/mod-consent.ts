import type { PressKind, Session } from '../../types'
import { pressesOf } from '../../core/domain/kept-presses'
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

/**
 * Longest a sending press stays open for its message, under Claude Code's 10 s budget for a press. A held message waits
 * out its Cancel, and a Merge also reads its PR before and after that wait.
 */
const CONSENT_WAIT_MS = SETTLED_MS + 4000

/** The kinds of press that may send a message to the agent, at once or once their Cancel runs out. */
const SENDING_KINDS: readonly PressKind[] = ['talk', 'handoff', 'mark']

/** A pane press kept open for its message. `pressId` is the controller's id for it, once the press learns it. */
type OpenAct = { rowId: string; pressId: number | null; isTaken: boolean; end: () => void }

const openActs: OpenAct[] = []

/**
 * The press each open act made, by the press's id: its row, the time its row's last press carries, and the delivery
 * it sent at once, or null for a message held for its Cancel.
 */
const presses = new Map<number, { rowId: string; at: number; deliveryId: string | null }>()

/** Presses that sent no message before their act learned its press id. */
const unsentPresses = new Set<number>()

/** Undo presses, by id, while they send the held messages and Done notices they left due. */
const releasingUndos = new Set<number>()

/**
 * Whether Claude Code may hold the message a press on row `rowId` sends: the mod saw the stop, or Claude Code refused
 * the row's last message for it, as a mod that reloaded since knows only from the row. A press in a desktop `Client`
 * carries no act through the hold, so the pane draws that row's links as buttons meanwhile.
 */
export function maySendBeHeld(lastActions: Session['lastActions'], rowId: string): boolean {
  if (sessionState.isSendHeld) return true

  return pressesOf(lastActions[rowId]).some(
    ({ delivery }) => delivery?.state === 'failed' && delivery.reason === STOPPED_REASON,
  )
}

async function mayBeHeld(m: Pick<Mod, 'atoms'>, rowId: string): Promise<boolean> {
  return sessionState.isSendHeld || maySendBeHeld((await m.atoms.session.read()).lastActions, rowId)
}

/**
 * Runs a press of `kind` on row `rowId` in the pane. While Claude Code may hold its message, a press that may send
 * stays open until its own message went, it turned out to send none, the hold lifted or `CONSENT_WAIT_MS` passed, so
 * its message can carry the person's act. An Undo may send too: the held messages it leaves due. `run` calls `started` with the id of the row press it started, as soon as it
 * knows it, and gives whether it started one: one that started none, as a blank Send or a repeat the controller
 * dropped, ends once `run` returns.
 */
export async function pressSending(
  m: Pick<Mod, 'atoms' | 'clock'>,
  press: { kind: PressKind | undefined; rowId: string; isUndo: boolean },
  run: (started: (pressId: number) => void) => Promise<boolean>,
) {
  const maySend = press.isUndo || (press.kind !== undefined && SENDING_KINDS.includes(press.kind))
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
    if (act.pressId !== null) {
      presses.delete(act.pressId)
      releasingUndos.delete(act.pressId)
    }
    if (openActs.length === 0) {
      presses.clear()
      unsentPresses.clear()
      releasingUndos.clear()
    }
  }
}

/** An open act that press `pressId` on row `rowId` may belong to: its own, or one that has not learned its id yet. */
const mayBeActOf = (a: OpenAct, pressId: number, rowId: string) =>
  a.pressId === pressId || (a.pressId === null && a.rowId === rowId)

/**
 * Notes that press `pressId` on row `rowId`, saved at `at`, sends its message as the delivery `deliveryId` at once, or
 * holds it for its Cancel when `deliveryId` is null.
 */
export function notePress(pressId: number, rowId: string, at: number, deliveryId: string | null) {
  if (openActs.some(a => mayBeActOf(a, pressId, rowId))) presses.set(pressId, { rowId, at, deliveryId })
}

/** Notes that Undo press `pressId` sends the held messages it left due, or with `isReleasing` false, that it is done. */
export function noteUndoRelease(pressId: number, isReleasing: boolean) {
  if (isReleasing) releasingUndos.add(pressId)
  else releasingUndos.delete(pressId)
}

/** A row's last press that a message carries, by the row's id and the press's time. */
type CarriedPress = { id: string; at: number }

/** The presses whose message is the delivery `deliveryId` in `s`. */
export function pressesOfDelivery(s: Session, deliveryId: string): CarriedPress[] {
  return Object.entries(s.lastActions).flatMap(([id, last]) =>
    pressesOf(last).flatMap(({ at, delivery }) =>
      delivery && 'id' in delivery && delivery.id === deliveryId ? [{ id, at }] : [],
    ),
  )
}

/**
 * The act of the open press whose message is the delivery `deliveryId`, which carries `carried`. A press that sent its
 * message at once noted its delivery. A message held for its Cancel takes the act of a press it carries that held its
 * message, the newest first, since that act stays open longest, or else the act of an Undo that is sending what it
 * left due. Call `settled` once Claude Code answered the message, which ends the press. A message no pane press sent
 * carries no act.
 */
export function takeConsent(
  deliveryId: string,
  carried: readonly CarriedPress[],
): { words: string; settled: () => void } | null {
  const sent = [...presses].find(([, p]) => p.deliveryId === deliveryId)
  const isHeldPress = (a: OpenAct) => {
    const press = a.pressId === null ? undefined : presses.get(a.pressId)
    return press?.deliveryId === null && carried.some(c => c.id === press.rowId && c.at === press.at)
  }
  const act = sent
    ? (openActs.find(a => !a.isTaken && a.pressId === sent[0]) ??
      openActs.find(a => !a.isTaken && mayBeActOf(a, sent[0], sent[1].rowId)))
    : (openActs.findLast(a => !a.isTaken && isHeldPress(a)) ??
      openActs.find(a => !a.isTaken && a.pressId !== null && releasingUndos.has(a.pressId)))
  if (!act) return null
  act.isTaken = true
  return { words: CONSENT_WORDS, settled: act.end }
}

/** Ends the open press `pressId` on row `rowId` once it sent no message and holds none. */
export function endUnsentActs(pressId: number, rowId: string) {
  presses.delete(pressId)
  const act = openActs.find(a => a.pressId === pressId)
  if (act) return void (act.isTaken || act.end())
  if (openActs.some(a => mayBeActOf(a, pressId, rowId))) unsentPresses.add(pressId)
}

/** Ends the open acts of the presses on row `rowId` that held their message, once an Undo there dropped it. */
export function endUndoneActs(rowId: string) {
  for (const act of openActs) {
    const press = act.pressId === null ? undefined : presses.get(act.pressId)
    if (!act.isTaken && press?.rowId === rowId && press.deliveryId === null) act.end()
  }
}

/** Notes that Claude Code takes the mod's messages again, and ends every press kept open for its message. */
export function liftSendHold() {
  sessionState.isSendHeld = false
  for (const act of openActs) act.end()
}
