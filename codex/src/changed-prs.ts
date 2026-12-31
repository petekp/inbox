// Refuses a kept press on a pull request that has changed since, before the agent gets it.

import { checkedPressOf, prPressRefusal } from '../../core/view/held-pr-press'
import type { HeldHost } from './beside-prompt'
import { readyMessages, refuseKept } from './kept'
import type { KeptHost, KeptSend } from './kept'
import type { SessionState } from './state'

type PrReadHost = KeptHost & Pick<HeldHost, 'refreshPrs'>

/**
 * Reads the PRs again when a press on one is among the messages `going`, and refuses each that no longer applies. A held
 * press has the same check in `releaseRows`, but the PR can change while Inbox keeps the message after that.
 */
export async function refuseChangedPrs(host: PrReadHost, going: (s: SessionState) => KeptSend[]): Promise<void> {
  const before = await host.read()
  if (!going(before).some(x => checkedPressOf(before, x) !== null)) return
  const readSince = host.now()
  await host.refreshPrs().catch(() => undefined)
  const s = await host.read()
  const goingIds = new Set(going(s).map(x => x.deliveryId))
  await refuseKept(host, s, x => {
    const press = goingIds.has(x.deliveryId) ? checkedPressOf(s, x) : null

    return press && prPressRefusal(s, press, readSince)
  })
}

/** The same for the messages that go to Codex's queue once no turn runs. */
export const refuseChangedPrsWhenIdle = (host: PrReadHost): Promise<void> =>
  refuseChangedPrs(host, s => (s.presence.isTurnRunning || s.stopped ? [] : readyMessages(s, host.now())))
