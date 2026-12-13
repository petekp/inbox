import type { PressKind } from '../../types'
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

/** The kinds of press that send a message to the agent, at once or once their Undo runs out. */
const SENDING_KINDS: readonly PressKind[] = ['talk', 'handoff', 'mark']

type OpenAct = { isTaken: boolean; end: () => void }

const openActs: OpenAct[] = []

/**
 * Whether Claude Code may hold the message a press on row `rowId` sends: the mod saw the stop, or Claude Code refused
 * the row's last message for it, as a mod that reloaded since knows only from the row.
 */
async function mayBeHeld(m: Pick<Mod, 'atoms'>, rowId: string): Promise<boolean> {
  if (sessionState.isSendHeld) return true
  const delivery = (await m.atoms.session.read()).lastActions[rowId]?.delivery
  return delivery?.state === 'failed' && delivery.reason === STOPPED_REASON
}

/**
 * Runs a press of `kind` on row `rowId` in the pane. While Claude Code may hold its message, a press that sends stays
 * open until its message went, the hold lifted or `CONSENT_WAIT_MS` passed, so its message can carry the person's act.
 */
export async function pressSending(
  m: Pick<Mod, 'atoms' | 'clock'>,
  press: { kind: PressKind | undefined; rowId: string },
  run: () => Promise<void>,
) {
  const sends = press.kind !== undefined && SENDING_KINDS.includes(press.kind)
  if (!sends || !(await mayBeHeld(m, press.rowId))) return run()
  let end = () => {}
  const ended = new Promise<void>(resolve => {
    end = resolve
  })
  const act: OpenAct = { isTaken: false, end }
  openActs.push(act)
  try {
    await run()
    await Promise.race([ended, m.clock.sleep(CONSENT_WAIT_MS)])
  } finally {
    openActs.splice(openActs.indexOf(act), 1)
  }
}

/**
 * The act of the oldest open press no message carries yet, for the message the mod sends now. Call `settled` once
 * Claude Code answered the message, which ends the press.
 */
export function takeConsent(): { words: string; settled: () => void } | null {
  const act = openActs.find(a => !a.isTaken)
  if (!act) return null
  act.isTaken = true
  return { words: CONSENT_WORDS, settled: act.end }
}

/** Notes that Claude Code takes the mod's messages again, and ends every press kept open for its message. */
export function liftSendHold() {
  sessionState.isSendHeld = false
  for (const act of openActs) act.end()
}
