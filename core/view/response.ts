import { RESPONSE_LEAD_PT } from './layout'

/** The arrow before a line that shows what the person sent, a typed reply or a picked answer, as omp and the terminal draw it. */
const RESPONSE_MARK = '↳'

/** What a screen reader says in place of the arrow, in a look that can name a drawing. */
export const RESPONSE_NAME = 'Your reply'

/**
 * The arrow as an icon, in points of a 12-point box: the stem down, around its corner, along to the tip, then the head.
 * `control` is the corner's.
 */
export const RESPONSE_ARROW = {
  stem: { from: [2, 1.5], to: [2, 5.3], control: [2, 7.3], corner: [4, 7.3], tip: [10, 7.3] },
  head: { from: [7.4, 4.6], tip: [10.1, 7.3], to: [7.4, 10] },
  stroke: 1.2,
} as const

const at = ([x, y]: readonly [number, number]) => `${x} ${y}`

/** `RESPONSE_ARROW` as the `d` of an SVG path. */
export const RESPONSE_ARROW_D = (({ stem, head }) =>
  `M${at(stem.from)}L${at(stem.to)}Q${at(stem.control)} ${at(stem.corner)}L${at(stem.tip)}M${at(head.from)}L${at(head.tip)}L${at(head.to)}`)(
  RESPONSE_ARROW,
)

/** A line that shows what the person sent: `words` after the arrow. A look that draws icons takes it apart with `responseWords`. */
export const responseLine = (words: string): string => `${RESPONSE_MARK} ${words}`

/**
 * The cells before the words of what the person sent: the arrow and its space, and a result mark's when `line` leads with
 * one, as "✓ ↳ Yes". Wrapped text lines up after them. 0 for any other line.
 */
export function responseLeadCells(line: string): number {
  return /^(?:\S\s)?↳\s/.exec(line)?.[0].length ?? 0
}

/**
 * How far in the words of a settled row's result start: past `mark`, an icon the line draws first, and past the arrow of
 * what the person sent. The words and the Undo or Cancel under them both start there. A result beside its title starts
 * no line, so its button starts at the title's edge. `resultWordsCells` is the same for a look drawn in cells, whose
 * mark and its space take `markCells`.
 */
export const resultWordsPt = (label: string, mark = ''): number =>
  (mark === '' ? 0 : RESPONSE_LEAD_PT) + (responseWords(label) === null ? 0 : RESPONSE_LEAD_PT)

export const resultWordsCells = (label: string, markCells: number): number => markCells + responseLeadCells(label)

/** The words of a line `responseLine` made, or null for any other line. Its space may have been made a no-break one. */
export function responseWords(line: string): string | null {
  return /^↳\s(.*)$/s.exec(line)?.[1] ?? null
}
