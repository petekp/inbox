// Which sessions wait for a message the person typed in omp's editor to reach the agent, and what goes beside it.

import { typedAt } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead } from '../../core/runtime/pressed-before-typed'
import type { SessionHost } from '../../core/runtime/session-host'
import type { TypedTime } from '../../types'
import type { OmpState } from './state'
import { OMP } from './texts'

/** What omp runs itself, with no message to the agent: a shell line, a Python line, or `.`, which goes on with the turn. */
const RUN_BY_OMP = /^\s*(!|\$\$?\s|\.\s*$)/

export function typedMessages() {
  /** When the person sent each session's last input, until the agent reads it. Null for one that no presses go beside. */
  const waiting = new Map<string, TypedTime | null>()

  return {
    isWaiting: (id: string) => waiting.has(id),
    /** The person submitted `text` in session `id`. Returns when, or null for a command. */
    submitted: (id: string, text: string, at: number, isRunOpen: boolean): TypedTime | null => {
      const typed = RUN_BY_OMP.test(text) ? null : typedAt(text, at)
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
