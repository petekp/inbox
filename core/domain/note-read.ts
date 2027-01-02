import type { Absence, AwayNote, Ledger, Move, Session } from '../../types'
import { coveredTo, hasAwayCallFailed, hasUncoveredChange, isAwayCallRunning } from './away-note'
import { AWAY_MS, movesOf } from './presence'
import { LOOK_MIN_MS } from './status-children'

type Watched = { ledger: Ledger } & Pick<Session, 'presence' | 'lastActions'>

/** From when on a look that began at `startedAt` shows the note on `absence`. A page left open since before the person was away shows it from when they came back. */
export function noteShownFrom({ at, endedAt }: Absence, startedAt: number): number {
  const isOnReturn = startedAt - at >= AWAY_MS

  return isOnReturn ? startedAt : Math.max(startedAt, endedAt ?? startedAt)
}

/**
 * Whether a look had told the person by `at` all that `note`, as the look drew it, will say of `absence`. That a call
 * failed is all it will say of the changes that call read.
 */
export function isToldBy(note: AwayNote | undefined, absence: Absence, { ledger }: Watched, at: number): boolean {
  const cameAt = note?.call?.endedAt ?? -Infinity
  const isStillWriting = Boolean(note?.held) || isAwayCallRunning(note, at) || at - cameAt < LOOK_MIN_MS
  const hasChange = ledger.overview !== null && hasUncoveredChange(ledger.overview, absence, null, at)

  return !isStillWriting && (!hasChange || Boolean(note?.answer) || hasAwayCallFailed(note, at))
}

/**
 * The first thing the person did outside the note on `back` under a look that had told them the note, or null.
 * `shownFrom` gives from when that look showed the page up to a time, or null when it did not show it then. A message or
 * press that ended the absence reads the note only when no work changed after its sentences were written.
 */
export function moveThatRead(s: Watched, back: Absence, shownFrom: (at: number) => number | null): Move | null {
  const o = s.ledger.overview
  const isReadBy = ({ at }: Move) => {
    const startedAt = shownFrom(at)
    if (startedAt === null || at - noteShownFrom(back, startedAt) < LOOK_MIN_MS) return false
    const isReturn = at === back.endedAt
    const hasNews = o !== null && hasUncoveredChange(o, back, coveredTo(back.note?.answer) ?? at, at)

    return isToldBy(back.note, back, s, at) && !(isReturn && hasNews)
  }

  return movesOf(s, back).find(isReadBy) ?? null
}
