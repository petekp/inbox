import type { SessionKey } from '../../core/domain/session-tree'
import type { ReadHooks } from './entry-reads'
import type { LookContext } from './look-presses'
import type { PanePages } from './pane-pages'

/** Tells the page on screen and the one to come of each read, and builds the rows the next draw shows. */
export function pageReadHooks(pages: () => { drawn: PanePages; next: PanePages }, cx: LookContext): ReadHooks {
  const pageOf = (key: SessionKey) => {
    const { drawn, next } = pages()
    return [drawn.page, next.page].find(page => page.key === key)
  }

  return {
    held: key => pageOf(key)?.took(cx),
    settled: key => pageOf(key)?.settled(cx),
    replaced: () => pages().next.prepareRows(Date.now()),
    changed: () => cx.notify(),
  }
}
