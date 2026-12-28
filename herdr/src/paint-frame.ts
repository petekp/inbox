import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { Paint, Theme } from './paint-theme'
import { EDGE, FILL_INSET, FILL_RADIUS, mixInto } from './paint-theme'

/** The share of the text color a box's fill mixes into the background, so it holds a surface of its own. */
const FILL_SHARE = 0.03

const surfaceOf = (t: Theme) => mixInto(t.foreground, t.background, FILL_SHARE)

/** The note's surface, behind its content. It fills the content's box, so it opens and shuts as the box springs. */
export const sinceSurfaceEl = (id: string, p: Paint): Element =>
  div().id(id).absolute().inset_0().rounded(FILL_RADIUS).bg(surfaceOf(p.t))

/** Where the fill of a row or a line sits, in from the panel's edges, and its corner. */
export const ROW_FILL = { left: FILL_INSET, right: FILL_INSET, radius: FILL_RADIUS }

/** From the edge of a fill to its text, which sits at `EDGE`. */
export const FILL_PAD = EDGE - FILL_INSET
