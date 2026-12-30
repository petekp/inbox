/**
 * When each chat's page was last in view, from what it says with each request, in the order the requests came. 0 is out
 * of view.
 *
 * A page is hidden both when the person closes the side panel and when another app covers the window, and nothing the
 * page can read tells which. So when a page that was in view hides, `isHostAppBehind` says whether another app came in
 * front. While one stays there, the tab is still open in the window the person comes back to, and counts as in view. A
 * page that hid with its app in front stays out of view until it shows again.
 */
export function makeTabViews(now: () => number, isHostAppBehind: () => Promise<boolean>) {
  const views = new Map<string, { inViewAt: number }>()

  return {
    inViewAt: (id: string): number | undefined => views.get(id)?.inViewAt,
    async heard(id: string, isInView: boolean): Promise<void> {
      const lastInViewAt = views.get(id)?.inViewAt ?? 0
      const view = { inViewAt: isInView ? now() : lastInViewAt }
      views.set(id, view)
      if (isInView || lastInViewAt === 0) return
      const isWindowCovered = await isHostAppBehind().catch(() => false)
      const isNewestRequest = views.get(id) === view
      if (isNewestRequest) view.inViewAt = isWindowCovered ? now() : 0
    },
  }
}
