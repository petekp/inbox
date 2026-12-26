import type { Button } from './blocks'
import type { Paint } from './paint-theme'
import { CONTROL_GAP } from './paint-theme'

/** The key a button in a line of buttons reports its width under, by its label, so a new label reads no old width. */
export const buttonWidthKey = (b: Button) => `width ${b.id} ${b.label}`

/**
 * How many of the quiet buttons after the last pill, at `lastPill`, fit on its line, `room` wide, as the buttons last
 * measured, or null until all have.
 */
export function besidePillCount(buttons: Button[], lastPill: number, p: Paint, room: number): number | null {
  const widths = buttons.flatMap(b => p.heights.widthOf(buttonWidthKey(b)) ?? [])
  if (widths.length < buttons.length) return null
  let lineWidth = 0
  for (const [n, width] of widths.entries()) {
    const isOnLine = lineWidth === 0 || lineWidth + CONTROL_GAP + width <= room
    if (!isOnLine && n > lastPill) return n - lastPill - 1
    lineWidth = isOnLine && lineWidth > 0 ? lineWidth + CONTROL_GAP + width : width
  }

  return buttons.length - 1 - lastPill
}
