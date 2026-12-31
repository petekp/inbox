import type { RenderSurface } from 'claude-code'

import { TAB_KEPT_MS } from '../../core/view/timing'
import { redraw } from './mod-drawn'
import type { Mod } from './mod-ports'
import { paneState } from './mod-state'

type PaneSightCalls = Parameters<typeof redraw>[0] & Pick<Mod, 'sendUi'>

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

export async function paneSeen(m: PaneSightCalls) {
  const now = await m.clock.now()
  comesBackAt(now)
  paneState.seenAt = now
  await paneReturned(m)
}

/**
 * Tells the controller that the pane opened anew. Until then, each drawing makes the open's move itself. A conversation
 * still loading opens the pane once its rows are drawn. When that fails, the pane shows the saved tab again.
 */
export async function paneReturned(m: PaneSightCalls) {
  const leftAt = paneState.returnedFrom
  if (leftAt === null) return
  try {
    if (paneState.loadingRevision === null) await m.sendUi([{ type: 'opened', leftAt }, 'read'])
    paneState.returnedFrom = null
  } catch (error) {
    paneState.returnedFrom = null
    await redraw(m)
    throw error
  }
}
