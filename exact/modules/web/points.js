import { dockIsHere } from './points-keyboard.js'
import { closed, dragging, opened, rowPressed, settled } from './points-stage.js'
import { pagerChanged, pagerEnded, setFlights } from './points-pager.js'

export { rowPressed }

/** Moves the page of a question's points. `e` is one part of it, as Exact made or changed it. */
export function pointsPart(e) {
  if (e.hatch === 'dock') dockIsHere(e.element)
  if (e.hatch === 'pager') pagerChanged(e)
  if (e.hatch === 'flights') setFlights(e.element)
  if (e.hatch !== 'stage') return
  if (!e.isNew) return settled(e.element, e.data)
  opened(e.element, e.data)
  dragging(e)
}

export function pointsPartEnded(e) {
  if (e.hatch === 'dock') dockIsHere(null)
  if (e.hatch === 'pager') pagerEnded(e)
  if (e.hatch === 'flights') setFlights(null)
  if (e.hatch === 'stage') closed(e.element)
}
