import type { PointsPage } from '../../core/view/points-page'
import { SPACE_UNIT } from '../../core/view/layout'

type Size = { width: number; height: number }

export const BAR_H = 11 * SPACE_UNIT
const BAND_H = 24 * SPACE_UNIT
/** The line of the words in a band whose strip has a line of its own. */
const WORDS_H = 18 * SPACE_UNIT
export const BAND_EDGE = 5 * SPACE_UNIT
export const PILL_H = 7.5 * SPACE_UNIT
export const THUMB_GAP = SPACE_UNIT
/** The space between a thumb and its ring, and the ring's own width. */
export const RING = { gap: 2, width: 2 }
export const FIELD_H = 10 * SPACE_UNIT
const FIELD_MAX_W = 140 * SPACE_UNIT
/** The space between two parts of the band that sit on one line. */
const PART_GAP = 6 * SPACE_UNIT
const THUMB = { least: 44, most: 84, share: 0.05, shape: 9 / 16 }
/** The most a thumb takes in a strip with a line of its own, so that line is as low as the comment field. */
const OWN_LINE_THUMB = 56
const CAPTION = { least: 220, most: 440, share: 0.27 }
const FIELD_MIN_W = 240
/** The room each control takes with the space after it. */
const CONTROL_W = { ok: 72, comment: 92, sides: 140 }
export const OPEN_MAX_W = 176
const LETTER_W = 7

/**
 * Where the parts of the window sit, at zoom 1. The band under the picture is one line: the words, the strip of points,
 * then the controls. The strip takes a line of its own above them where its thumbs would get too small, and the
 * controls one under the words where those would. None of it depends on which point shows, so nothing moves between two.
 */
export type PointsLayout = {
  width: number
  height: number
  /** The room for the picture, under the bar. */
  art: Size
  bandHeight: number
  /** The strip, or the comment field in its place. `bottom` is where its box ends above the window's bottom. */
  middle: { left: number; width: number; bottom: number; height: number }
  field: { left: number; width: number; bottom: number }
  caption: { width: number; bottom: number; height: number }
  controls: { width: number; bottom: number; height: number }
  thumb: Size | null
}

export function layoutOf({ width, height }: Size, { points }: Pick<PointsPage, 'points'>): PointsLayout {
  const inside = Math.max(0, width - 2 * BAND_EDGE)
  const openW = (label: string) => Math.min(OPEN_MAX_W, 28 + label.length * LETTER_W) + 8
  const extras = points.map(p => (p.before ? CONTROL_W.sides : 0) + (p.open ? openW(p.open.label) : 0))
  const controls = CONTROL_W.ok + CONTROL_W.comment + Math.max(0, ...extras)
  const beside = Math.min(CAPTION.most, Math.max(CAPTION.least, width * CAPTION.share))
  const middle = inside - beside - controls - 2 * PART_GAP
  const count = points.length
  const ring = 2 * (RING.gap + RING.width)
  const thumbIn = (room: number) =>
    Math.floor(Math.min(THUMB.most, Math.max(THUMB.least, width * THUMB.share), room / count - THUMB_GAP - ring))
  const hasStrip = count > 1
  const isOneLine = middle >= FIELD_MIN_W && (!hasStrip || thumbIn(middle) >= THUMB.least)
  const thumbW = isOneLine ? thumbIn(middle) : Math.floor(Math.min(OWN_LINE_THUMB, inside / count - THUMB_GAP - ring))
  const thumb = hasStrip ? { width: thumbW, height: Math.round(thumbW * THUMB.shape) } : null
  if (isOneLine) {
    const place = { left: BAND_EDGE + beside + PART_GAP, width: middle }
    const fieldW = Math.min(FIELD_MAX_W, middle)

    return {
      width,
      height,
      art: { width, height: Math.max(0, height - BAR_H - BAND_H) },
      bandHeight: BAND_H,
      middle: { ...place, bottom: 0, height: BAND_H },
      field: { left: place.left + (middle - fieldW) / 2, width: fieldW, bottom: (BAND_H - FIELD_H) / 2 },
      caption: { width: beside, bottom: 0, height: BAND_H },
      controls: { width: controls, bottom: 0, height: BAND_H },
      thumb,
    }
  }
  const isUnder = inside - controls - PART_GAP < CAPTION.least
  const controlsH = isUnder ? PILL_H + 2 * SPACE_UNIT : WORDS_H
  const under = isUnder ? controlsH : 0
  const middleH = Math.max(FIELD_H, (thumb?.height ?? 0) + ring) + 2 * SPACE_UNIT
  const middleBottom = under + WORDS_H
  const bandHeight = middleBottom + middleH

  return {
    width,
    height,
    art: { width, height: Math.max(0, height - BAR_H - bandHeight) },
    bandHeight,
    middle: { left: BAND_EDGE, width: inside, bottom: middleBottom, height: middleH },
    field: { left: BAND_EDGE, width: inside, bottom: middleBottom + SPACE_UNIT },
    caption: { width: isUnder ? inside : inside - controls - PART_GAP, bottom: under, height: WORDS_H },
    controls: { width: isUnder ? inside : controls, bottom: 0, height: controlsH },
    thumb,
  }
}
