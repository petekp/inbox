import type { RenderSurface } from 'claude-code'

import { TAB_KEPT_MS } from '../../core/view/timing'
import { redraw } from './mod-drawn'
import type { Mod } from './mod-ports'
import { paneState } from './mod-state'

type PaneSightCalls = Parameters<typeof redraw>[0] & Pick<Mod, 'clock' | 'sendUi'>

/** How often the desktop pane says that the app shows it, and so how early a minute away can end. */
export const SIGHT_POST_MS = 5000

/**
 * How many posts the pane misses while the Mac is awake before it counts as out of sight. The mod counts them on its own
 * timer, which stops with the pane's while the Mac sleeps, so one asleep with the pane in view misses at most three.
 */
const MISSED_POSTS = 6

/**
 * Notes at `now` that the desktop app shows the pane. The app hides it and shows it again, as for another chat, with no
 * event, so only the end of the pane's posts tells since when the person could not see it. True when that was over
 * `TAB_KEPT_MS` ago, which counts as opening the pane anew. A Mac that slept with the pane in view does not count. The
 * terminal says itself when its pane closes.
 */
function comesBackAt(now: number): boolean {
  const { seenAt } = paneState
  const isOutOfSight = paneState.missedPosts >= MISSED_POSTS
  if (seenAt === null || paneState.drawsTerminal || !isOutOfSight || now - seenAt < TAB_KEPT_MS) return false
  paneState.returnedFrom = seenAt
  paneState.seenAt = now
  paneState.missedPosts = 0

  return true
}

function countMissedPosts(m: Pick<Mod, 'clock'>) {
  paneState.missedPosts = 0
  paneState.sightTimer ??= m.clock.every(SIGHT_POST_MS, () => {
    paneState.missedPosts += 1
    if (paneState.missedPosts < MISSED_POSTS) return
    stopSightTimer()
    paneState.choicesInView.delete('desktop')
  })
}

function stopSightTimer() {
  paneState.sightTimer?.cancel()
  paneState.sightTimer = null
}

export function forgetSight() {
  stopSightTimer()
  paneState.missedPosts = 0
  paneState.seenAt = null
  paneState.returnedFrom = null
}

/** The person picks a tab, so the pane was in sight before the post that says so, and the pick comes after a return. */
export async function tabPressed(m: PaneSightCalls) {
  if (paneState.seenAt !== null) {
    paneState.seenAt = await m.clock.now()
    countMissedPosts(m)
  }
  await paneReturned(m).catch(() => undefined)
}

/** Whether this drawing is the pane's first since the app showed it again. */
export const isFirstDrawnBack = (surface: RenderSurface, now: number) => surface === 'desktop' && comesBackAt(now)

export async function paneSeen(m: PaneSightCalls) {
  const now = await m.clock.now()
  comesBackAt(now)
  paneState.seenAt = now
  countMissedPosts(m)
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
