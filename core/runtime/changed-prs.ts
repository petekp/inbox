// Whether a press on a pull request still applies, once its message has waited for the agent.

import type { Session } from '../../types'
import { checkedPressOf, prPressRefusal } from '../view/held-pr-press'
import type { SessionHost } from './session-host'

type Message = { deliveryId: string; text: string }

/**
 * Reads the PRs again when a press on one is among the messages `going`, and gives why each that no longer applies must
 * not go, by its delivery id. A held press has the same check in `releaseRows`, but the PR can change while the host
 * keeps the message after that.
 */
export async function changedPrRefusals<S extends Session>(
  host: Pick<SessionHost<S>, 'now' | 'read' | 'refreshPrs'>,
  going: (s: S) => readonly Message[],
): Promise<Map<string, string>> {
  const before = await host.read()
  if (!going(before).some(x => checkedPressOf(before, x) !== null)) return new Map()
  const readSince = await host.now()
  await host.refreshPrs().catch(() => undefined)
  const s = await host.read()

  return new Map(
    going(s).flatMap(x => {
      const press = checkedPressOf(s, x)
      const reason = press && prPressRefusal(s, press, readSince)

      return reason === null ? [] : [[x.deliveryId, reason] as const]
    }),
  )
}

/** The same for one message: why it must not go, or null when it still applies. */
export async function changedPrRefusal<S extends Session>(
  host: Pick<SessionHost<S>, 'now' | 'read' | 'refreshPrs'>,
  message: Message,
): Promise<string | null> {
  return (await changedPrRefusals(host, () => [message])).get(message.deliveryId) ?? null
}
