import { aloneOrigin, fromLineRoom, leadCutShare } from '../../core/view/from-line-room'
import { fromParts, type RowFrom } from '../../core/view/scoped-from'
import type { Sizes } from './heights'

/** `DOT` in Herdr's own font, as measured in a picture of its window. */
const HERDR_DOT_PT = 12

/** How far a part of a line gives way where the line is too long: its share of the cut, and the least width it keeps. */
type Share = { shrink: number; least: number }

/** What an open row's line says, and how its first part and its `ending`, which holds the rest, share its room. */
type LineShares = {
  hasLead: boolean
  name: string
  origin: string
  nameLeast: number
  lead: Share
  ending: Share
}

const NOT_CUT: Share = { shrink: 0, least: 0 }
const CUT_ALONE: Share = { shrink: 1, least: 0 }

type WorkedOut = { whole: LineShares; nameless: LineShares; alone: LineShares; nameNeeds: number; firstNeeds: number }

const everyShares = (first: string | null, from: RowFrom, sizes: Sizes): WorkedOut =>
  sizes.once(JSON.stringify([first, from.name, from.origin]), () => workOut(first, from))

function workOut(first: string | null, from: RowFrom): WorkedOut {
  const parts = fromParts(first, from)
  const { name, origin } = parts
  const { leadLeast, nameLeast, nameNeeds, firstNeeds } = fromLineRoom(parts, { dotPt: HERDR_DOT_PT })
  const isLeadCut = leadLeast > 0
  const isNameCut = nameLeast > 0
  const isCutTogether = isLeadCut && isNameCut
  const isNameCutAlone = isNameCut && !isLeadCut

  return {
    whole: {
      hasLead: Boolean(first),
      name,
      origin,
      nameLeast,
      lead: isCutTogether
        ? { shrink: leadCutShare(parts, HERDR_DOT_PT), least: leadLeast }
        : isNameCutAlone
          ? NOT_CUT
          : CUT_ALONE,
      ending: isCutTogether ? { shrink: 1, least: nameNeeds - leadLeast } : isNameCut ? CUT_ALONE : NOT_CUT,
    },
    nameless: { hasLead: Boolean(first), name: '', origin, nameLeast: 0, lead: CUT_ALONE, ending: NOT_CUT },
    alone: { hasLead: false, name: '', origin: aloneOrigin(origin), nameLeast: 0, lead: NOT_CUT, ending: NOT_CUT },
    nameNeeds,
    firstNeeds,
  }
}

/**
 * How an open row's line, which says `first` and then where the row came from, shares `room` (`FromLineRoom`). Where
 * `first` is the end of a longer text (`isContinued`), it is cut and never left out, so the text shows that it goes on.
 */
export function lineShares(
  first: string | null,
  from: RowFrom,
  { room, isContinued = false }: { room: number; isContinued?: boolean },
  sizes: Sizes,
): LineShares {
  const { whole, nameless, alone, nameNeeds, firstNeeds } = everyShares(first, from, sizes)
  if (room < firstNeeds && !isContinued) return alone

  return room < nameNeeds ? nameless : whole
}

/** Works out the shares of a line, which grow with its words, so the row's own draw only reads them (`Sizes.once`). */
export const workOutShares = (first: string | null, from: RowFrom, sizes: Sizes): void =>
  void everyShares(first, from, sizes)
