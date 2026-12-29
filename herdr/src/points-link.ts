import type { Context } from 'gpui-kit'
import type { PaneContext } from './paint-context'
import type { PointPictures } from './point-pictures'
import type { SessionPage } from './session-page'

/** What the window of a question's points uses of the pane that opened it. */
export type PointsLink = {
  page: SessionPage
  pictures: PointPictures
  isMotionReduced: () => boolean
  /** Runs what the person did in the window, as the pane runs an event on one of its rows. */
  run: (cx: Context, act: (own: PaneContext) => void) => void
  /** Has the window draw what changed. The window sets it. */
  changed: () => void
  /** Closes the window, though the pane has not shown yet what closed it. */
  left(): void
  /** Tells the pane that Herdr closed the window itself. */
  closed(): void
}

/** The links of the open windows, by the name in each window's props. Herdr runs every copy of a mod in one module. */
export const pointsLinks = new Map<string, PointsLink>()
