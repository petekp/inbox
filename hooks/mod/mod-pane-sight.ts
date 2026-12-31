import type { RenderSurface } from 'claude-code'

import { TAB_KEPT_MS } from '../../core/view/timing'
import type { Mod } from './mod-ports'
import { paneState } from './mod-state'

/** How often the desktop pane says that the app shows it, and so how early a minute away can end. */
export const SIGHT_POST_MS = 5000

/**
 * Notes at `now` that the desktop app shows the pane. The app hides it and shows it again, as for another chat, with no
 * event, so only the end of the pane's posts tells since when the person could not see it. True when that was over
 * `TAB_KEPT_MS` ago, which counts as opening the pane anew. The terminal says itself when its pane closes.
 */
function comesBackAt(now: number): boolean {
  const { seenAt } = paneState
  if (seenAt === null || paneState.drawsTerminal || now - seenAt < TAB_KEPT_MS) return false
  paneState.returnedFrom = seenAt
  paneState.seenAt = now

  return true
}

/** Whether this drawing is the pane's first since the app showed it again. */
export const isFirstDrawnBack = (surface: RenderSurface, now: number) => surface === 'desktop' && comesBackAt(now)

export async function paneSeen(m: Pick<Mod, 'clock' | 'sendUi'>) {
  const now = await m.clock.now()
  const isBack = comesBackAt(now)
  paneState.seenAt = now
  if (isBack) await paneReturned(m)
}

/** Tells the controller that the pane opened anew. Until it has heard, each drawing makes the open's move itself. */
export async function paneReturned(m: Pick<Mod, 'sendUi'>) {
  if (paneState.returnedFrom === null) return
  await m.sendUi([{ type: 'opened', leftAt: paneState.returnedFrom }, 'read'])
  paneState.returnedFrom = null
}
