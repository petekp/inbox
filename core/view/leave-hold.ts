import { LEAVE_FADE_MS } from './row-motion'
import type { RowTrack } from './row-motion'

/**
 * How long a space that starts to grow at `now` waits for the blocks that leave, in ms, from the tracks of the blocks a
 * look draws. A block that leaves holds its space while its content fades out over `LEAVE_FADE_MS`, after `frameDelayMs`
 * when a look's first draw only sets where the move starts (such as Herdr's `NEXT_FRAME_MS`; 0 in the Codex tab), and
 * then its space closes. So whichever draw brings the growth, nothing grows before the last of those spaces starts to
 * close. 0 while no block holds its space.
 */
export function leaveWaitMs(tracks: Iterable<RowTrack>, now: number, frameDelayMs = 0): number {
  let wait = 0
  for (const t of tracks) {
    if (t.state === 'leaving') wait = Math.max(wait, t.since + frameDelayMs + LEAVE_FADE_MS - now)
  }

  return wait
}

/**
 * Each row's padding from `padsOf`, where the rows that stay are padded as if the rows that leave had gone. A row that
 * leaves keeps its own padding while it fades out and its space closes. Its neighbours take their new padding in the
 * draw that starts its leave, so their spacing moves with the leave rather than once the row is dropped.
 */
export function padsWithoutLeaving<R, P>(rows: R[], isLeaving: (row: R) => boolean, padsOf: (rows: R[]) => P[]): P[] {
  const all = padsOf(rows)
  const kept = padsOf(rows.filter(r => !isLeaving(r)))
  let k = 0

  return rows.map((r, n) => {
    const pad = isLeaving(r) ? all[n] : kept[k++]
    if (pad === undefined) throw new Error('padsOf returned fewer pads than rows')

    return pad
  })
}
