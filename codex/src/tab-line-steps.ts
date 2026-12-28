import { enteredByPress, stepRow, withLeaving } from '../../core/view/row-motion'
import type { BannerView } from '../../core/view/banners'
import type { TextLevel } from '../../core/view/status-page-parts'
import { drawnRows } from './tab-state'
import { drawsAtRest } from './tab-sight'

/** A line of text that comes and goes inside the tab, such as a press's status. */
export type TextLine = { id: string; text: string; level?: TextLevel }

/** A banner under the tab bar, keyed by its kind. */
export type BannerLine = { id: string; banner: BannerView }

export const bannerMotion = (kind: string) => `banner-${kind}`

/**
 * Steps lines through the row states, as `stepLists` does for rows. A line that `lines` brings in after the last draw
 * grows in, and a line it drops leaves from the place it had. With `isPressed`, the lines belong to a row whose press
 * is out or just answered, so a line that grows in shows faint at once (`enteredByPress`). With no last draw, every
 * line is drawn at rest.
 */
export function stepLines<T extends { id: string }>(
  lines: T[],
  lastLines: T[] | undefined,
  motion: (id: string) => string,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
  isPressed = false,
): T[] {
  const listed = new Set(lines.map(l => l.id))
  const wasDrawn = new Set((lastLines ?? []).map(l => l.id))
  const entries = withLeaving(
    lines,
    lastLines ?? [],
    l => l.id,
    l => drawnRows.has(motion(l.id)),
  )

  return entries.filter(l => {
    const id = motion(l.id)
    const before = drawnRows.get(id)
    const isNew = lastLines !== undefined && !wasDrawn.has(l.id)
    const stepped = stepRow(before?.track, listed.has(l.id) ? 'closed' : 'gone', now, isNew, drawsAtRest())
    const track = isPressed ? enteredByPress(stepped, now) : stepped
    if (!track) return false
    if (track !== before?.track) changed.add(id)
    drawnRows.set(id, { track })
    kept.add(id)
    return true
  })
}

/** How a connector moves with the rows it joins: it leaves or enters with them, or null while it rests. */
type ConnectorMotion = 'leaving' | 'entering' | null

/** `leaving` once every one of `motions` is leaving, `entering` while every one of them enters, else null. */
export function connectorMotion(motions: string[]): ConnectorMotion {
  const states = motions.map(m => drawnRows.get(m)?.track.state)
  if (states.length > 0 && states.every(s => s === 'leaving')) return 'leaving'
  if (states.length > 0 && states.every(s => s === 'entering')) return 'entering'

  return null
}

/** The class that makes a connector fade as `connectorMotion` says. */
const CONNECTOR_CLASSES = { leaving: 'connector-leaving', entering: 'connector-entering' } as const

const connectorClass = (motion: ConnectorMotion) => (motion ? CONNECTOR_CLASSES[motion] : '')

/** The class of the connector from a row to the rows under it, drawn with the motion keys `under`, or null with none. */
export const connectorOf = (under: string[]): string | null =>
  under.length > 0 ? connectorClass(connectorMotion(under)) : null

/** A line's motion key, and its buttons out of reach while it leaves. */
export const lineMotion = (motion: string | undefined) =>
  motion ? { 'data-motion': motion, inert: drawnRows.get(motion)?.track.state === 'leaving' } : {}

/** Whether the row drawn under the motion key `key` gives is leaving. */
export const isLeavingLine = (key: (id: string) => string) => (row: { id: string }) =>
  drawnRows.get(key(row.id))?.track.state === 'leaving'

/** The motion keys of the rows drawn under the row at `n`: the rows after it that sit deeper, leaving rows too. */
export function rowsUnder(rows: { id: string; depth: number }[], n: number, motion: (id: string) => string): string[] {
  const depth = rows[n]?.depth ?? 0
  const under: string[] = []
  for (const r of rows.slice(n + 1)) {
    if (r.depth <= depth) break
    under.push(motion(r.id))
  }

  return under
}
