// Which sessions wait for a message the person typed in omp's editor to reach the agent, and what goes beside it.

import { typedAt } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead } from '../../core/runtime/pressed-before-typed'
import type { SessionHost } from '../../core/runtime/session-host'
import type { TypedMessage } from '../../types'
import type { OmpState } from './state'
import { OMP } from './texts'

export function typedMessages() {
  /** The last message each session's person typed, until the agent reads it. Null for one typed during a run. */
  const waiting = new Map<string, TypedMessage | null>()

  return {
    isWaiting: (id: string) => waiting.has(id),
    /** The person submitted `text` in session `id`. */
    submitted: (id: string, text: string, at: number, isRunOpen: boolean): TypedMessage => {
      const typed = typedAt(text, at)
      waiting.set(id, isRunOpen ? null : typed)

      return typed
    },
    /** Session `id`'s message reached the agent, or never will. */
    settled: (id: string) => void waiting.delete(id),
    /** What the agent reads beside `text` about the presses made before it, or null. */
    pressedBefore: async (host: SessionHost<OmpState>, id: string, text: string): Promise<string | null> => {
      const pressed = await givePressedBefore(OMP, host, text, waiting.get(id) ?? null)
      if (pressed) await pressedBeforeRead(host, pressed.deliveryId)

      return pressed?.note ?? null
    },
  }
}
