import { cellWidth, graphemesOf } from '../domain/text'

// The widest character in each group, in points, in the 13 pt system font as AppKit measures it. Any other
// character counts as the widest group, so an estimate is never narrower than the text.
const CHAR_GROUPS: [chars: string, pt: number][] = [
  ["ijl|I ',.:;/\\!\u00a0", 4],
  ['ftr()[]{}', 4.9],
  ['aceksvxyz-*"`?1J', 7.4],
  ['bdghnopqu_EFL27›', 7.95],
  ['ABKPRSTVXYZ0345689#$+<=>^~', 8.8],
  ['CDGHNOQUw&', 10],
]
const CHAR_PT = new Map(CHAR_GROUPS.flatMap(([chars, pt]) => [...chars].map(c => [c, pt] as const)))
const WIDEST_CHAR_PT = 12.6
/** An emoji or a wide East Asian character, which a terminal draws in two cells. */
const WIDE_CHAR_PT = 17
/** How wide one line of `text` is at most, in points, in the 13 pt system font. */
export function systemTextPt(text: string): number {
  let pt = 0
  for (const segment of graphemesOf(text)) {
    const cells = cellWidth(segment)
    pt += cells === 0 ? 0 : cells === 2 ? WIDE_CHAR_PT : (CHAR_PT.get(segment) ?? WIDEST_CHAR_PT)
  }
  return pt
}
