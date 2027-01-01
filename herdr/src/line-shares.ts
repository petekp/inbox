import { aloneOrigin, fromLineRoom, leadCutShare, onlyMachineCutNeeds } from '../../core/view/from-line-room'
import { fromParts, type RowFrom } from '../../core/view/scoped-from'
import type { Sizes } from './heights'

/** `DOT` in Herdr's own font, as measured in a picture of its window. */
const HERDR_DOT_PT = 12

/** How far a part of a line gives way where the line is too long: its share of the cut, and the widths it keeps to. */
export type Share = { shrink: number; least: number; most?: number }

/** What an open row's line says, and how its first part and its `ending`, which holds the rest, share its room. */
type LineShares = {
  hasLead: boolean
  name: string
  origin: string
  lead: Share
  ending: Share
  nameShare: Share
  originShare: Share
}

/** The shares of a line whose machine is cut to its least, and of one at least `needs` wide, where only it is cut. */
type Cuts = { tight: LineShares; machineOnly: LineShares; needs: number }

const NOT_CUT: Share = { shrink: 0, least: 0 }
const CUT_ALONE: Share = { shrink: 1, least: 0 }

type WorkedOut = { whole: Cuts; nameless: Cuts; alone: LineShares; nameNeeds: number; firstNeeds: number }

const everyShares = (first: string | null, from: RowFrom, sizes: Sizes): WorkedOut =>
  sizes.once(JSON.stringify([first, from.name, from.agent, from.machine]), () => workOut(first, from))

function workOut(first: string | null, from: RowFrom): WorkedOut {
  const parts = fromParts(first, from)
  const { leadLeast, nameLeast, originLeast, nameNeeds, firstNeeds } = fromLineRoom(parts, { dotPt: HERDR_DOT_PT })
  const origin = `${parts.agent}${parts.machine}`
  const isLeadCut = leadLeast > 0
  const isNameCut = nameLeast > 0
  const isMachineCut = originLeast > 0
  const isCutTogether = isLeadCut && isNameCut
  const isNameCutAlone = isNameCut && !isLeadCut

  const cutsOf = (tight: LineShares): Cuts => ({
    tight,
    machineOnly: {
      ...tight,
      ...{ lead: NOT_CUT, ending: CUT_ALONE, nameShare: NOT_CUT },
      originShare: { shrink: 1, least: originLeast },
    },
    needs: isMachineCut ? onlyMachineCutNeeds({ ...parts, name: tight.name }, originLeast, HERDR_DOT_PT) : Infinity,
  })
  const atLeast: Share = isMachineCut ? { ...NOT_CUT, most: originLeast } : NOT_CUT
  const nameless = { hasLead: Boolean(first), name: '', origin, nameShare: NOT_CUT, originShare: atLeast }
  const aloneShare = isMachineCut ? CUT_ALONE : NOT_CUT

  return {
    whole: cutsOf({
      ...nameless,
      name: parts.name,
      lead: isCutTogether
        ? { shrink: leadCutShare(parts, originLeast, HERDR_DOT_PT), least: leadLeast }
        : isNameCutAlone
          ? NOT_CUT
          : CUT_ALONE,
      ending: isCutTogether ? { shrink: 1, least: nameNeeds - leadLeast } : isNameCut ? CUT_ALONE : NOT_CUT,
      nameShare: { shrink: 1, least: nameLeast },
    }),
    nameless: cutsOf({ ...nameless, lead: CUT_ALONE, ending: NOT_CUT }),
    alone: {
      ...nameless,
      ...{ hasLead: false, origin: aloneOrigin(origin), lead: NOT_CUT, ending: aloneShare, originShare: aloneShare },
    },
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

  const { tight, machineOnly, needs } = room < nameNeeds ? nameless : whole

  return room < needs ? tight : machineOnly
}

/** Works out the shares of a line, which grow with its words, so the row's own draw only reads them (`Sizes.once`). */
export const workOutShares = (first: string | null, from: RowFrom, sizes: Sizes): void =>
  void everyShares(first, from, sizes)
