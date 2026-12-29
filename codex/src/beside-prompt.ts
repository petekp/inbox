// Gives the presses that wait for Cancel beside the prompt the person typed after them, and settles them once Codex has run it.

import { randomUUID } from 'node:crypto'

import { typedSinceTurn } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead } from '../../core/runtime/pressed-before-typed'
import { recordDelivery } from '../../core/runtime/session-presses'
import { withUnconfirmed } from '../../core/view/press-reducer'
import { lockedCommandStore } from '../../node-host/session-state'
import type { HookInput } from './hook'
import { SETTLE_WINDOW_MS } from './settle'
import type { sessionStore, SessionState } from './state'
import { CODEX } from './texts'

/**
 * Codex keeps about 2,500 tokens of what a hook adds to a prompt, 10,000 bytes, and replaces the rest with a path to a
 * file. The rest of the notes can grow a little between their measure and their write.
 */
const CONTEXT_BYTES = 9_000

type Store = ReturnType<typeof sessionStore>

/** What a hook releases held presses with. */
export const heldHost = (store: Store, dir: string, id: string, now: () => number) => ({
  ...store,
  commands: lockedCommandStore(dir, id, now),
  newId: randomUUID,
  settleWindowMs: SETTLE_WINDOW_MS,
})

type HeldHost = ReturnType<typeof heldHost>

/**
 * What the agent reads beside the prompt in `input` about the presses made before it, or null. `before` is the session
 * as the prompt finds it, and `notes` the prompt's other notes. Codex runs this hook before it accepts the prompt, so
 * the presses read queued until `settleBesidePrompt` sees the prompt's turn run.
 */
export async function giveBesidePrompt(
  host: HeldHost,
  input: HookInput,
  before: SessionState,
  notes: string[],
): Promise<string | null> {
  if (input.agent_id || !input.turn_id) return null
  const { turn_id: turnId, prompt = '' } = input
  const room = CONTEXT_BYTES - Buffer.byteLength(notes.join('\n\n'))
  const pressed = await givePressedBefore(CODEX, host, prompt, typedSinceTurn(before, prompt, await host.now()), room)
  if (!pressed) return null
  await host.update(s => ({ ...s, besidePrompt: { turnId, deliveryId: pressed.deliveryId } }))

  return pressed.note
}

/**
 * Settles the presses given beside the last prompt, at a later hook. A hook of that prompt's turn shows the agent has
 * them. A hook of another turn does not say whether Codex refused the prompt or the person stopped its turn, so the
 * presses then read not confirmed.
 */
export async function settleBesidePrompt(host: HeldHost, input: HookInput): Promise<void> {
  const { besidePrompt } = await host.read()
  if (!besidePrompt || input.agent_id || !input.turn_id) return
  const { turnId, deliveryId } = besidePrompt
  if (input.turn_id === turnId) await pressedBeforeRead(host, deliveryId)
  else {
    const reason = 'Codex did not say whether it ran the prompt these went beside.'
    await recordDelivery(host, deliveryId, { state: 'unconfirmed', reason }, s => {
      const text = s.sent.find(send => send.deliveryId === deliveryId)?.text

      return text === undefined ? s : { ...s, lastActions: withUnconfirmed(s.lastActions, text, undefined, deliveryId) }
    })
  }
  await host.update(({ besidePrompt: _, ...s }) => s)
}
