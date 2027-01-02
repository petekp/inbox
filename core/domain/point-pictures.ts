import type { Point } from '../../types'
import { MAX_POINTS } from './field-limits'
import { previewsOf } from './option-previews'

export const PICTURE_MAX_BYTES = 5 * 1024 * 1024
export const PICTURE_MAX_SIDE = 8000

const PICTURE_PATH = /^\/.*\.(?:png|jpe?g|webp|gif|svg)$/i

/** Whether a point's preview is a picture file, which a look can draw. Any other file, page or link opens from a button. */
export const isPicture = (preview: string): boolean => PICTURE_PATH.test(preview)

/** A picture's width and height, in pixels, or in an SVG's own units. */
export type PictureSize = { width: number; height: number }

/**
 * Where a host copied a picture and its size, null for an SVG that gives none, or why it kept none, as the page and the
 * agent read it after "No picture:".
 */
export type PictureCopy = { path: string; size: PictureSize | null } | { problem: string }

/** What a look shows in place of a picture, given why the host kept none. */
export const noPictureText = (problem: string): string => `No picture: ${problem}`

/** The pictures a tool call names, each by the path it gives. */
export type PointPictures = ReadonlyMap<string, PictureCopy>

export const NO_POINT_PICTURES: PointPictures = new Map()

/**
 * The picture files a `record` call that takes `fields` may give its points, or those of the question its id names. The
 * previews of a call with options are for those.
 */
export function pointPicturePaths(raw: Readonly<Record<string, unknown>>, fields: readonly string[]): string[] {
  const hasOptions = Array.isArray(raw.options) && raw.options.length > 0
  const mayHavePoints =
    fields.includes('points') && !hasOptions && (Array.isArray(raw.points) || typeof raw.id === 'string')
  if (!mayHavePoints || !Array.isArray(raw.previews)) return []
  const names = raw.previews.slice(0, MAX_POINTS).map((_, i) => String(i))
  const targets = Object.values(previewsOf(raw, names).previews)

  return [...new Set(targets.filter(isPicture))]
}

/** What point previews become once the host has copied their pictures. A host that copies none keeps the path given. */
export function copiedPreview(
  preview: string | undefined,
  pictures: PointPictures,
): Pick<Point, 'preview' | 'noPicture'> {
  if (preview === undefined) return {}
  const copy = pictures.get(preview)
  if (copy === undefined) return { preview }

  return 'path' in copy ? { preview: copy.path } : { noPicture: copy.problem }
}

/** What a record's answer says when some of its points' pictures were left out. */
export function picturesLeftOutText(
  input: Readonly<Record<string, unknown>>,
  points: readonly Point[] | undefined,
): string {
  const leftOut = (points ?? []).flatMap(p => (p.noPicture ? [`"${p.name}" (${p.noPicture})`] : []))

  return Array.isArray(input.previews) && leftOut.length > 0
    ? ` The user sees no picture for ${leftOut.join(', ')}.`
    : ''
}

type PictureKind = 'png' | 'jpg' | 'webp' | 'gif' | 'svg'

/** `width` and `height` are null for an SVG, which has no pixels, and where the bytes read do not reach them. */
type PictureHead = { kind: PictureKind; width: number | null; height: number | null }

const asciiAt = (bytes: Uint8Array, start: number, length: number) =>
  Array.from(bytes.subarray(start, start + length), byte => String.fromCharCode(byte)).join('')

/** The number in `count` bytes from `start`, with the largest byte first, or last for `isLittle`. Null past the end. */
function numberAt(bytes: Uint8Array, start: number, count: number, isLittle = false): number | null {
  const part = [...bytes.subarray(start, start + count)]
  if (part.length < count) return null

  return (isLittle ? part.toReversed() : part).reduce((sum, byte) => sum * 256 + byte, 0)
}

const plusOne = (n: number | null) => (n === null ? null : n + 1)

function webpSize(bytes: Uint8Array): Pick<PictureHead, 'width' | 'height'> {
  const chunk = asciiAt(bytes, 12, 4)
  if (chunk === 'VP8X')
    return { width: plusOne(numberAt(bytes, 24, 3, true)), height: plusOne(numberAt(bytes, 27, 3, true)) }
  if (chunk === 'VP8L') {
    const packed = numberAt(bytes, 21, 4, true)
    if (packed === null) return { width: null, height: null }
    return { width: (packed % 0x4000) + 1, height: (Math.floor(packed / 0x4000) % 0x4000) + 1 }
  }
  const side = (start: number) => {
    const n = numberAt(bytes, start, 2, true)
    return n === null ? null : n % 0x4000
  }

  return { width: side(26), height: side(28) }
}

/** The JPEG markers that start a frame, which holds the size: C0 to CF but for C4, C8 and CC. */
const isFrameMarker = (marker: number) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)

function jpegSize(bytes: Uint8Array): Pick<PictureHead, 'width' | 'height'> {
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0
    if (isFrameMarker(marker)) return { width: numberAt(bytes, at + 7, 2), height: numberAt(bytes, at + 5, 2) }
    at += marker === 0xff ? 1 : 2 + (numberAt(bytes, at + 2, 2) ?? 0)
  }

  return { width: null, height: null }
}

/** How far into a file its first element is looked for, so that a large file of another kind takes no time to refuse. */
const SVG_ROOT_WITHIN = 64 * 1024

/** What the first bytes of a file say it is, or null when it is none of the kinds a look draws. */
export function pictureHead(bytes: Uint8Array): PictureHead | null {
  if (asciiAt(bytes, 1, 3) === 'PNG' && bytes[0] === 0x89)
    return { kind: 'png', width: numberAt(bytes, 16, 4), height: numberAt(bytes, 20, 4) }
  if (asciiAt(bytes, 0, 4) === 'GIF8')
    return { kind: 'gif', width: numberAt(bytes, 6, 2, true), height: numberAt(bytes, 8, 2, true) }
  if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') return { kind: 'webp', ...webpSize(bytes) }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: 'jpg', ...jpegSize(bytes) }

  return isSvg(asciiAt(bytes, 0, Math.min(bytes.length, SVG_ROOT_WITHIN)))
    ? { kind: 'svg', width: null, height: null }
    : null
}

/** The size an SVG that starts with `text` gives itself, by its sides or else its view box, or null when it gives none. */
export function svgSize(text: string): PictureSize | null {
  const box = /viewBox=["'][\d.\s,-]*?([\d.]+)[\s,]+([\d.]+)["']/i.exec(text)
  const sides = /<svg[^>]*?\swidth=["']([\d.]+)(?:px)?["'][^>]*?\sheight=["']([\d.]+)(?:px)?["']/i.exec(text)
  const [, width, height] = (sides ?? box ?? []).map(Number)

  return width && height ? { width, height } : null
}

/** What may stand before the first element of an SVG: its XML line, comments and document type, each with its end. */
const BEFORE_ROOT = [
  ['<?', '?>'],
  ['<!--', '-->'],
  ['<!', '>'],
] as const

function isSvg(text: string): boolean {
  let at = text.indexOf('<')
  while (at >= 0) {
    const skipped = BEFORE_ROOT.find(([start]) => text.startsWith(start, at))
    if (!skipped) return /^<svg[\s>]/i.test(text.slice(at, at + 5))
    const end = text.indexOf(skipped[1], at)
    at = end < 0 ? -1 : text.indexOf('<', end)
  }

  return false
}
