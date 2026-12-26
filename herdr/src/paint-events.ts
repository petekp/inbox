import type { Context } from 'gpui-kit'
import type { Button } from './blocks'
import { clickOwnTitle, listOf, type DrawnOn } from './page-rows'
import type { PaneContext } from './paint-context'
import type { Paint } from './paint-theme'
import type { PanePages } from './pane-pages'

/** Runs what an element's event does on the pane. */
type Run = (cx: Context, run: (cx: PaneContext) => void) => void

/** What the events of a page use of the pane. */
type EventsHost = {
  movePage(place: string, move: (pages: PanePages) => void, cx: PaneContext): void
  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: PaneContext): void
}

type PageEvents = Pick<Paint, 'takeKeys' | 'press' | 'collapse' | 'select' | 'pick' | 'open' | 'redraw'>

/** What the elements of the page `place`, drawn on `drawnOn`, do when the person uses them. Each event runs through `by`. */
export const pageEvents = (
  host: EventsHost,
  drawnOn: DrawnOn,
  place: string,
  takeKeys: (cx: PaneContext) => void,
  by: Run,
): PageEvents => ({
  takeKeys: on => by(on, takeKeys),
  press: (b, on, isAll) => by(on, c => host.pressButton(drawnOn, b, { isKey: false, isAll: isAll === true }, c)),
  collapse: (id, isCollapsed, on, isAll) =>
    by(on, c => {
      const from = listOf(drawnOn, id)
      if (from) from.list.toggleCollapse(id, c)
      else clickOwnTitle(drawnOn, { id, isCollapsed, isAll: isAll === true }, c)
    }),
  select: (id, on) =>
    by(on, c => {
      const from = listOf(drawnOn, id)
      if (from) from.list.selectRow(id, c)
      else clickOwnTitle(drawnOn, { id, isCollapsed: false, isAll: false }, c)
    }),
  pick: (tab, on) => by(on, c => host.movePage(place, to => to.pick(tab, c), c)),
  open: (key, on, header, tab) => by(on, c => host.movePage(place, to => to.open(key, c, header, tab), c)),
  redraw: on => by(on, c => c.notify()),
})
