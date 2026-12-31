import { CLOSED_MARKS, QUESTION_MARK, TASK_MARK, WAITS_ON_YOU_MARK } from '../../core/view/help'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import { markShape, mutedMarkShape } from '../../core/view/marks'
import { RESPONSE_ICON_PT, RESPONSE_LEAD_PT } from '../../core/view/layout'
import { RESPONSE_ARROW, RESPONSE_ARROW_D } from '../../core/view/response'
import { DARK_TONES, LIGHT_TONES, toneColors, type ToneName } from '../../core/view/tones'
import { WORKING } from './palettes'
import {
  DESKTOP_ANSWER_BUTTON_PT,
  DESKTOP_ANSWER_CORNER_PT,
  DESKTOP_CELL_PT,
  DESKTOP_LINE_PT,
  DESKTOP_TREE_AT,
} from './pane-sizes'

/**
 * A timed button `width` points wide, in a native answer Button's height and corners, with a fill that empties. The app
 * draws an Svg as an image, which runs SMIL animation, so the fill moves without the pane redrawing. An image cannot
 * read the app's theme, so it follows the color scheme instead.
 */
export function undoSvg(label: string, width: number, fraction: number, leftMs: number): string {
  const height = DESKTOP_ANSWER_BUTTON_PT
  const corner = DESKTOP_ANSWER_CORNER_PT
  const left = (width * fraction).toFixed(1)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<style>.used{fill:rgba(255,255,255,0.6)}.left{fill:rgba(0,0,0,0.06)}.edge{fill:none;stroke:rgba(0,0,0,0.1)}` +
    `text{fill:#0b0b0b}@media (prefers-color-scheme: dark){.used{fill:rgba(255,255,255,0.05)}` +
    `.left{fill:rgba(255,255,255,0.1)}.edge{stroke:none}text{fill:#f0efec}}</style>` +
    `<clipPath id="shape"><rect width="${width}" height="${height}" rx="${corner}"/></clipPath>` +
    `<g clip-path="url(#shape)"><rect class="used" width="${width}" height="${height}"/>` +
    `<rect class="left" width="${left}" height="${height}">` +
    `<animate attributeName="width" from="${left}" to="0" dur="${leftMs}ms" fill="freeze"/></rect></g>` +
    `<rect class="edge" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${corner - 0.5}"/>` +
    `<text x="${width / 2}" y="${height / 2}" dominant-baseline="central" text-anchor="middle" ` +
    `font-family="-apple-system, system-ui, sans-serif" font-size="14">${label}</text></svg>`
  )
}
/**
 * Text draws one color in both
 * appearances, which the mod cannot read, but an Svg follows the system's light or dark setting, so this takes the
 * shared tone for each, as the Codex tab does. It gives the Svg's source and the cells it takes.
 */
export function toneSvg(tone: ToneName, mark: string, tint?: string): { source: string; cells: number } {
  const { light, dark } = toneColors(tone)
  // A marker needs only 3:1, so an error mark takes a stronger red than text could.
  const [lightMark, darkMark] = tint
    ? [tint, tint]
    : tone === 'error'
      ? [LIGHT_TONES.errorMark, DARK_TONES.errorMark]
      : [light, dark]
  const isTreeMark = mark === WAITS_ON_YOU_MARK.mark || mark === TASK_MARK.mark || mark === QUESTION_MARK.mark
  const isFindingMark = tone === 'issue' || tone === 'opportunity'
  const shape = isFindingMark ? findingMarkShape(mark) : desktopMarkShape(mark)
  const cells = isTreeMark || isFindingMark ? WAITS_MARK_CELLS : 1

  return { source: markSvg(mark, shape, lightMark, darkMark, cells), cells }
}
/** Where a desktop tree's trunk runs in a mark's Svg, in points from its left edge. */
const TRUNK_MID_PT = DESKTOP_TREE_AT * DESKTOP_CELL_PT
/**
 * ◆ as a square diamond centred on the trunk, as wide as the Svg's left edge leaves it whole. The system font draws ◆
 * wider than a cell, so as text in a one-cell Svg it lost its right half.
 */
const WAITS_MARK_PT = 2 * TRUNK_MID_PT
const WAITS_MARK_CELLS = Math.ceil(WAITS_MARK_PT / DESKTOP_CELL_PT)
function waitsMarkShape(midY: number): string {
  const half = WAITS_MARK_PT / 2
  const points = [
    [TRUNK_MID_PT, midY - half],
    [TRUNK_MID_PT + half, midY],
    [TRUNK_MID_PT, midY + half],
    [TRUNK_MID_PT - half, midY],
  ]

  return `<polygon points="${points.map(([x, y]) => `${x!.toFixed(2)},${y!.toFixed(2)}`).join(' ')}" fill="currentColor"/>`
}
/** An issue's ▲ or an opportunity's ✦, centred where Asks centres its marks. A failing check's ▲ keeps the left edge. */
const findingMarkShape = (mark: string): string =>
  `<g transform="translate(${TRUNK_MID_PT - 4} 0)">${markShape(mark, DESKTOP_LINE_PT / 2) ?? ''}</g>`
/** An open task's □ is a box 6 of 8 pt wide, which reads smaller here than the text ?, so it is scaled about its middle. */
const CHECKBOX_SCALE = 1.25
/**
 * A toned mark's shape on desktop, or null for one the Svg draws as text from its left edge. An open question's ? and
 * an open task's □ are centred where ◆ is.
 */
export function desktopMarkShape(mark: string): string | null {
  if (mark === WAITS_ON_YOU_MARK.mark) return waitsMarkShape(DESKTOP_LINE_PT / 2)
  if (mark === QUESTION_MARK.mark)
    return `<text x="${TRUNK_MID_PT}" y="${DESKTOP_LINE_PT / 2}" dominant-baseline="central" text-anchor="middle">?</text>`
  const shape = markShape(mark, DESKTOP_LINE_PT / 2)
  if (shape === null || mark !== TASK_MARK.mark) return shape
  const mid = DESKTOP_LINE_PT / 2

  return `<g transform="translate(${TRUNK_MID_PT - 4 * CHECKBOX_SCALE} ${mid * (1 - CHECKBOX_SCALE)}) scale(${CHECKBOX_SCALE})">${shape}</g>`
}
/** A muted mark's color in an Svg, in the light and dark appearances. */
const MUTED_MARK = { light: '#595959', dark: '#a8a8a8' }
/** A working mark's color in an Svg, which cannot read the theme's text key. */
const WORKING_MARK = { light: LIGHT_TONES.working, dark: DARK_TONES.working }
/** A pane color in an Svg, which cannot read a theme key: a key other than the working mark's draws muted. */
export const svgColorsOf = (color: string): { light: string; dark: string } =>
  color.startsWith('#') ? { light: color, dark: color } : color === WORKING ? WORKING_MARK : MUTED_MARK
/** A mark in an Svg `cells` wide: its `shape` when it has one, else its text. */
function markSvg(mark: string, shape: string | null, lightMark: string, darkMark: string, cells = 1): string {
  const width = cells * DESKTOP_CELL_PT
  const height = DESKTOP_LINE_PT
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<style>text{font-family:-apple-system,system-ui,sans-serif;font-size:14px;fill:currentColor}` +
    `.mark{color:${lightMark}}` +
    `@media (prefers-color-scheme: dark){.mark{color:${darkMark}}}</style>` +
    (shape === null
      ? `<text class="mark" x="0" y="${height / 2}" dominant-baseline="central">${escapeXml(mark)}</text>`
      : `<g class="mark">${shape}</g>`) +
    `</svg>`
  )
}
/** The cells the arrow before what the person sent takes, with the space after it. */
const RESPONSE_SVG_CELLS = RESPONSE_LEAD_PT / DESKTOP_CELL_PT
/** That arrow, in the color of its line. */
export function responseSvg({ light, dark }: { light: string; dark: string }): { source: string; cells: number } {
  const top = (DESKTOP_LINE_PT - RESPONSE_ICON_PT) / 2
  const shape =
    `<path transform="translate(0 ${top})" d="${RESPONSE_ARROW_D}" fill="none" stroke="currentColor" ` +
    `stroke-width="${RESPONSE_ARROW.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`

  return { source: markSvg('', shape, light, dark, RESPONSE_SVG_CELLS), cells: RESPONSE_SVG_CELLS }
}
/** The pane's ● and ○ glyphs, as measured in the app: 11 pt across, centred 6.55 pt into the mark column. */
const MARK_GLYPH_PT = 11
const MARK_GLYPH_MID_PT = 6.55
export const RUNNING_SVG_CELLS = 2
/**
 * A muted mark the pane draws as a shape, and the cells its Svg takes, or null for one it draws as text. The ✗ fits one
 * cell. The ◌ and ⊘ rings are as wide as the font's ○, so they take the running mark's two cells.
 */
export function mutedMarkSvg(mark: string, light: string, dark: string): { source: string; cells: number } | null {
  const shape = mutedMarkShape(mark, DESKTOP_LINE_PT / 2, { x: MARK_GLYPH_MID_PT, y: DESKTOP_LINE_PT / 2 })
  if (shape === null) return null
  const cells = mark === CLOSED_MARKS.lapsed ? 1 : RUNNING_SVG_CELLS
  return { source: markSvg(mark, shape, light, dark, cells), cells }
}
/**
 * A running mark on desktop: a dot that fades and returns. SMIL runs it, since a pane redraw loop stops clicks there.
 * Each pane redraw starts the animation again, so it begins at the clock's point in the pulse.
 */
export function runningSvg(now: number, colors: { light: string; dark: string } = MUTED_MARK): string {
  const width = RUNNING_SVG_CELLS * DESKTOP_CELL_PT
  const height = DESKTOP_LINE_PT
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<style>.mark{fill:${colors.light}}@media (prefers-color-scheme: dark){.mark{fill:${colors.dark}}}</style>` +
    `<circle class="mark" cx="${MARK_GLYPH_MID_PT}" cy="${height / 2}" r="${MARK_GLYPH_PT / 2}">` +
    `<animate attributeName="opacity" values="1;0.3;1" dur="${RUNNING_PULSE_MS}ms" begin="-${now % RUNNING_PULSE_MS}ms" repeatCount="indefinite"/>` +
    `</circle></svg>`
  )
}
function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
