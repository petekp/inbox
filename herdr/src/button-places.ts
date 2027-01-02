/** One part of an open row's panel, as a body line or a line of buttons. `above` is the space over what it draws. */
export type PanelPart = { key: string; above: number; buttonIds: readonly string[] }

/** What the panel of the open row `id` draws, from its top down, with `pad` under it. */
export type OpenPanel = { id: string; parts: readonly PanelPart[]; pad: number }

/** How far up from the end of a row a button starts and ends, at zoom 1. */
type FromEnd = { top: number; bottom: number }

const KEPT = 400

/**
 * Where the buttons of the open row are in it. gpui-kit tells an element's size and never its place, so each part of the
 * row's panel reports its height, and a button's place is the sum of the parts from it to the row's end.
 */
export class ButtonPlaces {
  /** Each part's height as the app last reported it, which its zoom has scaled. */
  private readonly reported = new Map<string, number>()
  private row: (OpenPanel & { zoom: number }) | null = null

  measured(key: string, height: number): void {
    this.reported.delete(key)
    this.reported.set(key, height)
    for (const oldest of this.reported.keys()) {
      if (this.reported.size <= KEPT) return
      this.reported.delete(oldest)
    }
  }

  /** Notes what the open row draws at `zoom`. */
  drew(row: OpenPanel, zoom: number): void {
    this.row = { ...row, zoom }
  }

  /** The open row, when button `buttonId` is one of its panel's, or null. */
  rowOf(buttonId: string): string | null {
    return this.row?.parts.some(part => part.buttonIds.includes(buttonId)) ? this.row.id : null
  }

  /** The place of a button of row `rowId`, or null while the row is not the open one or has not measured. */
  of(rowId: string, buttonId: string): FromEnd | null {
    if (this.row?.id !== rowId) return null
    const { parts, zoom, pad } = this.row
    const at = parts.findIndex(part => part.buttonIds.includes(buttonId))
    const part = parts[at]
    if (part === undefined) return null
    const heights = parts.slice(at).map(({ key }) => this.reported.get(key))
    if (!heights.every(height => height !== undefined)) return null
    const [own = 0, ...under] = heights.map(height => height / zoom)
    const bottom = under.reduce((sum, height) => sum + height, pad)

    return { top: bottom + own - part.above, bottom }
  }
}
