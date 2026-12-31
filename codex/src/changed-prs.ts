// Refuses a kept press on a pull request that has changed since, before the agent gets it.

import { changedPrRefusals } from '../../core/runtime/changed-prs'
import type { HeldHost } from './beside-prompt'
import { readyMessages, refuseKept } from './kept'
import type { KeptHost, KeptSend } from './kept'
import type { SessionState } from './state'

type PrReadHost = KeptHost & Pick<HeldHost, 'refreshPrs'>

/** Refuses each of the messages `going` whose press on a PR no longer applies, by `changedPrRefusals`. */
export async function refuseChangedPrs(host: PrReadHost, going: (s: SessionState) => KeptSend[]): Promise<void> {
  const refusals = await changedPrRefusals(host, going)
  if (refusals.size > 0) await refuseKept(host, await host.read(), x => refusals.get(x.deliveryId) ?? null)
}

/** The same for the messages that go to Codex's queue once no turn runs. */
export const refuseChangedPrsWhenIdle = (host: PrReadHost): Promise<void> =>
  refuseChangedPrs(host, s => (s.presence.isTurnRunning || s.stopped ? [] : readyMessages(s, host.now())))
