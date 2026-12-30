import type { HostApp } from './host-app'
import { POLL_MS } from './settle'

/**
 * Whether the person can see a chat's Inbox tab. `tabInViewAt`: when its page last said it was in view, or 0 once it is
 * hidden. `tabCoveredApp`: the desktop app that holds the tab, when another app hid the page, else null.
 */
export type TabInView = { tabInViewAt: number; tabCoveredApp: HostApp | null }

export const OUT_OF_VIEW: TabInView = { tabInViewAt: 0, tabCoveredApp: null }

export type ViewHost = {
  /** The desktop app when another app came in front of it as its page hid, else null. */
  covered: () => Promise<HostApp | null>
  isBehind: (app: HostApp) => Promise<boolean>
}

export const NO_VIEW_HOST: ViewHost = { covered: async () => null, isBehind: async () => false }

/** `isBehind` with one answer for every chat that asks within `POLL_MS`. */
function sharedIsBehind(now: () => number, isBehind: ViewHost['isBehind']): ViewHost['isBehind'] {
  let last: { at: number; asn: string; answer: Promise<boolean> } | null = null

  return app => {
    if (last === null || last.asn !== app.asn || now() - last.at >= POLL_MS)
      last = { at: now(), asn: app.asn, answer: isBehind(app).catch(() => false) }

    return last.answer
  }
}

/**
 * What each chat's page says about being in view, taken in the order its requests came. `savedView` gives what the
 * server before this one saved.
 *
 * A page is hidden both when the person closes the side panel and when another app covers the window, and nothing the
 * page can read tells which. So when a page that was in view hides, `host.covered` says whether another app hid it. The
 * tab is then still open in the window the person comes back to. A page still hidden once its app is in front again is
 * out of view.
 */
export function makeTabViews(now: () => number, host: ViewHost, savedView: (id: string) => Promise<TabInView>) {
  const asked = new Map<string, Promise<TabInView>>()
  const known = new Map<string, TabInView>()
  const isBehind = sharedIsBehind(now, host.isBehind)
  const hiddenView = async (before: TabInView): Promise<TabInView> => {
    if (before.tabCoveredApp !== null) return (await isBehind(before.tabCoveredApp)) ? before : OUT_OF_VIEW
    if (before.tabInViewAt === 0) return OUT_OF_VIEW

    return { tabInViewAt: 0, tabCoveredApp: await host.covered().catch(() => null) }
  }

  return {
    lastOf: (id: string): TabInView | undefined => known.get(id),
    async heard(id: string, isInView: boolean): Promise<void> {
      const before = asked.get(id) ?? savedView(id).catch(() => OUT_OF_VIEW)
      const view = isInView ? Promise.resolve({ tabInViewAt: now(), tabCoveredApp: null }) : before.then(hiddenView)
      asked.set(id, view)
      const heard = await view
      const isNewestRequest = asked.get(id) === view
      if (isNewestRequest) known.set(id, heard)
    },
  }
}
