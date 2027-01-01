import { DOT } from './rows'
import type { fromParts } from './scoped-from'
import { systemTextPt } from './text-width'

/** The widest part of the line, in points, that is never cut, and the most a longer one keeps: about six letters and its "…". */
const CUT_PART_PT = 56
/** The most of its estimated width a cut part keeps, so that it never keeps more than its words take. */
const KEPT_SHARE = 0.75
/** `DOT` in the 13 pt system font, as AppKit measures it. */
const DOT_PT = 19

const textPt = (text: string, dotPt: number): number =>
  text.split(DOT).reduce((pt, part, n) => pt + systemTextPt(part) + (n === 0 ? 0 : dotPt), 0)

const leastPt = (wordsPt: number): number => (wordsPt > CUT_PART_PT ? Math.min(CUT_PART_PT, KEPT_SHARE * wordsPt) : 0)

/**
 * How the line under an open row's title shares its room, in points. Where the line is too long, its first part and the
 * session's name are cut together, in proportion to their length, to no less than `leadLeast` and `nameLeast`. Each is 0
 * for a part too short to cut. A line narrower than `nameNeeds` leaves out the name, and one narrower than `firstNeeds`
 * leaves out whichever part comes first, each with its dot. The agent and machine stay whole.
 */
export type FromLineRoom = { leadLeast: number; nameLeast: number; nameNeeds: number; firstNeeds: number }

export const NO_LINE_ROOM: FromLineRoom = { leadLeast: 0, nameLeast: 0, nameNeeds: 0, firstNeeds: 0 }

/** The line's room in text `scale` times as large as the 13 pt system font, with `dotPt` the width of `DOT` at 13 pt. */
export function fromLineRoom(
  { lead, name, origin }: ReturnType<typeof fromParts>,
  { scale = 1, dotPt = DOT_PT }: { scale?: number; dotPt?: number } = {},
): FromLineRoom {
  const leadPt = textPt(lead, dotPt)
  const namePt = textPt(name, dotPt)
  const nameDotPt = lead && name ? dotPt : 0
  const leadLeast = leastPt(leadPt)
  const nameWordsLeast = leastPt(namePt - nameDotPt)
  const nameLeast = nameWordsLeast > 0 ? nameWordsLeast + nameDotPt : 0
  const leadKept = leadLeast || leadPt
  const nameKept = nameLeast || namePt
  const originPt = textPt(origin, dotPt)
  const scaled = (pt: number) => Math.ceil(pt * scale)

  return {
    leadLeast: scaled(leadLeast),
    nameLeast: scaled(nameLeast),
    nameNeeds: scaled(leadKept + nameKept + originPt),
    firstNeeds: lead || name ? scaled((lead ? leadKept : nameKept) + originPt) : 0,
  }
}

/** The agent and machine as the only part of a line, with no dot before them. */
export const aloneOrigin = (origin: string): string => (origin.startsWith(DOT) ? origin.slice(DOT.length) : origin)

/** How many times its own length the first part is cut by, for each time `ending`, the name with the agent and machine, is. */
export function leadCutShare({ name, origin }: { name: string; origin: string }, dotPt = DOT_PT): number {
  const namePt = textPt(name, dotPt)

  return (namePt + textPt(origin, dotPt)) / Math.max(1, namePt)
}
