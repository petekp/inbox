import type { Decision, SessionStatus } from '../../types'
import { CHOICE_KEPT_MS, unreplacedChoices } from '../domain/choices'
import { DECIDED_KEPT } from '../domain/status-limits'
import { isHeldUnderHand } from './shown-absence'
import type { NoteHolds } from './shown-absence'
import { earliestOf } from './timing'

type Choices = Pick<SessionStatus, 'decided' | 'decidedSeenAt'>

/**
 * When `d` leaves the page: once the session counts it as seen, or `CHOICE_KEPT_MS` after a look first showed the line
 * with it. Null while neither has happened.
 */
export function choiceLeavesAt({ decidedSeenAt = -Infinity }: Choices, d: Decision): number | null {
  const countedAt = d.seenAt ?? (d.at <= decidedSeenAt ? -Infinity : null)

  return earliestOf([countedAt, d.lineSeenAt === undefined ? null : d.lineSeenAt + CHOICE_KEPT_MS])
}

/**
 * The choices the line counts at `now`, without those it shows only for the person's reply. A choice made under the
 * person's hand waits and replaces none until they stop, and one due to leave then stays. A replaced choice never comes
 * back once the one that replaced it left.
 */
export function countedChoices(o: Choices, now: number, holds: NoteHolds): Decision[] {
  const arrived = (o.decided ?? []).filter(d => !isHeldUnderHand(d.at, now, holds))
  const isOver = (d: Decision) => {
    const at = choiceLeavesAt(o, d)

    return at !== null && at <= now && !isHeldUnderHand(at, now, holds)
  }

  return unreplacedChoices(arrived)
    .filter(d => !isOver(d))
    .slice(-DECIDED_KEPT)
}
