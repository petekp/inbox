// Which sessions wait for a message the person typed in omp's editor to reach the agent, and what goes beside it.

import { typedAt } from '../../core/domain/presence'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import { withWaitsEnded } from '../../core/runtime/held-waits'
import { givePressedBefore, pressedBeforeRead, queuedBefore } from '../../core/runtime/pressed-before-typed'
import type { SessionHost } from '../../core/runtime/session-host'
import { messageTyped, withTypedTime } from '../../core/runtime/session-turns'
import type { TypedTime } from '../../types'
import type { OmpState } from './state'
import { isRunByOmp } from './omp-commands'
import { OMP } from './texts'

/** The change a submitted message makes to its session's saved state, given whether the session is a delegate's. */
type Submitted = (s: OmpState, delegate: DelegateRead) => OmpState

export function typedMessages(commandNames: () => string[]) {
  /** When the person sent each session's last input, until the agent reads it. Null for one that no presses go beside. */
  const waiting = new Map<string, TypedTime | null>()
  /** When the person sent the message they typed before each session's last one. */
  const typedBefore = new Map<string, number>()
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
    /** Notes that the person submitted `text` in session `id`, and returns the change to its saved state. */
    submitted: (id: string, text: string, at: number, isRunOpen: boolean): Submitted => {
      const typed = isRunByOmp(text, commandNames()) ? null : typedAt(text, at)
      waiting.set(id, isRunOpen ? null : typed)
      if (typed) unread.set(id, [...(unread.get(id) ?? []), { text: text.trim(), typed }])

      return (s, delegate) => {
        if (typed) typedBefore.set(id, s.presence.typedTime?.at ?? 0)

        return withTypedTime(messageTyped(s, at, text, delegate), typed)
      }
    },
    /** Session `id`'s last input reached the agent. */
    settled: (id: string) => void waiting.delete(id),
    /** Session `id` ended or was cleared, so the agent reads none of its messages. */
    forget: (id: string) => {
      waiting.delete(id)
      typedBefore.delete(id)
      unread.delete(id)
    },
    /** What the agent reads beside `text` about the presses made before it. */
    notesBeside: async (host: SessionHost<OmpState>, id: string, text: string): Promise<string[]> => {
      const typed = read(id, text)
      const before = { typedBefore: typedBefore.get(id) }
      const pressed = await givePressedBefore(OMP, host, text, waiting.get(id) ?? null, before)
      if (pressed) await pressedBeforeRead(host, pressed.deliveryId)
      if (typed) await host.update(withWaitsEnded)
      const queued = queuedBefore(await host.read(), text, typed)

      return [pressed?.note, queued].filter(note => note !== undefined && note !== null)
    },
  }
}
