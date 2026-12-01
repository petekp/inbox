import { LEAVE_FADE_MS } from './row-motion'
import type { RowTrack } from './row-motion'

/**
 * How long a space that starts to grow at `now` waits for the blocks that leave, in ms, from the tracks of the blocks a
 * look draws. A block that leaves holds its space while its content fades out over `LEAVE_FADE_MS`, from the draw its
 * leave starts, and then its space closes. So whichever draw brings the growth, nothing grows before the last of those
 * spaces starts to close. 0 while no block holds its space.
 */
export function leaveWaitMs(tracks: Iterable<RowTrack>, now: number): number {
  let wait = 0
  for (const t of tracks) if (t.state === 'leaving') wait = Math.max(wait, t.since + LEAVE_FADE_MS - now)

  return wait
}
