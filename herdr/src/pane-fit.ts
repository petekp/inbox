import { EDGE, END_SPACE, FILL_INSET, MARK_W, NARROW_PANE, statusStep } from './paint-theme'

/**
 * Whether the pane is narrow and the list's room, at zoom 1, from the pane's width and the list's height as the app
 * reported them, which its zoom has already scaled.
 */
export const paneFit = (reported: { paneWidth: number; listHeight: number | null }, zoom: number) => {
  const width = reported.paneWidth / zoom

  return {
    isNarrow: width < NARROW_PANE,
    listRoom: reported.listHeight === null ? null : Math.max(0, reported.listHeight / zoom - EDGE - END_SPACE),
    rowTextRoom: Math.max(0, width - MARK_W - 2 * EDGE),
    edge: EDGE,
    step: statusStep(width),
    tabRowRoom: Math.max(0, width - 2 * FILL_INSET),
  }
}

/** A size callback that keeps what `read` takes from a box's size as `view[key]`, and draws again when that changed. */
export const onSize =
  <V, K extends keyof V>(view: V, key: K, read: (size: { width: number; height: number }) => V[K]) =>
  (size: { width: number; height: number }, cx: { notify(): void }) => {
    const value = read(size)
    if (value === view[key]) return
    view[key] = value
    cx.notify()
  }
