import type { SessionView } from '../../core/view/session-view'
import { pointsPage } from '../../core/view/points-page'
import { allRows } from '../../core/view/rows'
import type { Block } from './blocks'
import { pointBlockId, pointsBlocks } from './draw-points'
import type { PictureContext, PointPictures } from './point-pictures'
import { drawPointsOuts } from './points-out'
import type { SessionPage } from './session-page'

/** The points page of the question open on `page`: its blocks, and the block it opens at. */
export type PointsDrawn = { blocks: Block[]; startsAt: string | null }

/** Null while no question's points are open in `view`, as once the question went. */
export function pointsDrawn(
  { ui, queue, machine }: Pick<SessionPage, 'ui' | 'queue' | 'machine'>,
  view: SessionView | null,
  pictures: PointPictures,
  now: number,
  cx: PictureContext,
): PointsDrawn | null {
  const points = view && pointsPage(ui, view, 'herdr')
  const row = points && allRows(view).find(r => r.id === points.id)
  if (!points || !row) return null
  const screen = {
    row,
    unfolded: ui.statusUnfolded,
    pictureOf: (path: string) => pictures.shownOf(path, machine, now, cx),
  }
  const blocks = drawPointsOuts(pointsBlocks(points, screen), row.id, queue)

  return { blocks, startsAt: points.startsAt && pointBlockId(points.id, points.startsAt) }
}
