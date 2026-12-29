// Which sessions wait for a message the person typed in omp's editor to reach the agent, and what goes beside it.

import { typedAt } from '../../core/domain/presence'
import { withWaitsEnded } from '../../core/runtime/held-waits'
import { givePressedBefore, pressedBeforeRead, queuedBefore } from '../../core/runtime/pressed-before-typed'
import type { SessionHost } from '../../core/runtime/session-host'
import type { TypedTime } from '../../types'
import type { OmpState } from './state'
import { isRunByOmp } from './omp-commands'
import { OMP } from './texts'

export function typedMessages(commandNames: () => string[]) {
  /** When the person sent each session's last input, until the agent reads it. Null for one that no presses go beside. */
  const waiting = new Map<string, TypedTime | null>()
  /** The messages the person typed in each session that the agent has not read, oldest first. */
  const unread = new Map<string, { text: string; typed: TypedTime }[]>()

  /** When the person typed `text`, which the agent now reads. */
  const read = (id: string, text: string): TypedTime | null => {
    const messages = unread.get(id) ?? []
    const at = messages.findLastIndex(message => message.text === text.trim())
    if (at < 0) return null
    unread.set(id, messages.slice(at + 1))

    return messages[at]?.typed ?? null
  }

  return {
    isWaiting: (id: string) => waiting.has(id),
    /** The person submitted `text` in session `id`. Returns when, or null for a command. */
    submitted: (id: string, text: string, at: number, isRunOpen: boolean): TypedTime | null => {
      const typed = isRunByOmp(text, commandNames()) ? null : typedAt(text, at)
      waiting.set(id, isRunOpen ? null : typed)
      if (typed) unread.set(id, [...(unread.get(id) ?? []), { text: text.trim(), typed }])

      return typed
    },
    /** Session `id`'s last input reached the agent. */
    settled: (id: string) => void waiting.delete(id),
    /** Session `id` ended or was cleared, so the agent reads none of its messages. */
    forget: (id: string) => {
      waiting.delete(id)
      unread.delete(id)
    },
    /** What the agent reads beside `text` about the presses made before it. */
    notesBeside: async (host: SessionHost<OmpState>, id: string, text: string): Promise<string[]> => {
      const typed = read(id, text)
      const pressed = await givePressedBefore(OMP, host, text, waiting.get(id) ?? null)
      if (pressed) await pressedBeforeRead(host, pressed.deliveryId)
      if (typed) await host.update(withWaitsEnded)
      const queued = queuedBefore(await host.read(), text, typed)

      return [pressed?.note, queued].filter(note => note !== undefined && note !== null)
    },
  }
}
