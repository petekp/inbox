import { CHOICE_KEPT_MS, isChoiceId } from '../../core/domain/choices'
import { closedAt } from '../../core/domain/ledger-close'
import { lastHereOf, movesOf, noteEndsAt } from '../../core/domain/presence'
import { cancelEndsAt } from '../../core/view/choice-reply'
import { messageDueTimes } from '../../core/view/message-ends'
import { isHeldSend } from '../../core/view/pressed'
import { readUnderLook } from '../../core/view/shown-absence'
import { FOLD_QUIET_MS, isSeenAt, isShownSince, lastCameAt, type Holds } from '../../core/view/timing'
import { notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiState } from '../../core/view/ui-controller-types'
import type { LastAction, RowNote, Session } from '../../types'

/** How often a pointer moving or scrolling over the list counts as list use, so a move does not run the controller per frame. */
export const LIST_INPUT_STEP_MS = 250

/** Everything a view reads of the controller's state. A view is built from this and never from the state itself. */
export type ViewInputs = { holds: Holds; notes: Record<string, RowNote> }

export const viewInputsOf = (ui: UiState, now: number): ViewInputs => ({ holds: holdsOf(ui, now), notes: notesOf(ui) })

/**
 * When a close or press was made, whether its message is held, so Cancel can keep its row on a tab shown since, and
 * whether its message may be on its way, so its row and the space of its Cancel can stay on such a tab.
 */
export type PlacingTime = { at: number; isHeld: boolean; mayBeOnItsWay: boolean }

const mayBeOnItsWay = ({ delivery }: LastAction): boolean =>
  delivery?.state === 'held' || delivery?.state === 'queued' || delivery?.state === 'unconfirmed'

/** The times of `s` a view compares `shownSince` with. */
export const placingTimes = ({ ledger, lastActions }: Session): PlacingTime[] => [
  ...[...ledger.closed, ...ledger.closedFindings].map(c => ({ at: closedAt(c), isHeld: false, mayBeOnItsWay: false })),
  ...Object.values(lastActions).map(last => ({
    at: last.at,
    isHeld: isHeldSend(last),
    mayBeOnItsWay: mayBeOnItsWay(last),
  })),
]

/**
 * The times `shownAbsence` and `decidedLine` compare `shownSince` and `listInput` with: when the Status page's note
 * ended, by `now`, what the person did up to then, when the agent made each choice alone, when those or the replies to
 * them were counted as seen, and when each choice's last day on the page ended, by `now`.
 */
export function noteEndTimes(s: Session, now: number): PlacingTime[] {
  const { back } = s.presence
  const endedAt = back ? noteEndsAt(s, back) : null
  const here = lastHereOf(s)
  const ends = endedAt === null || endedAt > now || here === null ? [] : [endedAt, here.at]
  const moves = back ? movesOf(s, back).map(m => m.at) : []
  const dayEndOf = (lineSeenAt = Infinity) =>
    lineSeenAt + CHOICE_KEPT_MS <= now ? lineSeenAt + CHOICE_KEPT_MS : undefined
  const choices = [
    ...(s.ledger.overview?.decided ?? []).flatMap(({ at, seenAt, lineSeenAt }) => [at, seenAt, dayEndOf(lineSeenAt)]),
    ...Object.values(s.lastActions).map(last => last.resultSeenAt),
  ]
  const known = choices.filter(at => at !== undefined)

  return [...new Set([...ends, ...moves, ...known])].map(at => ({ at, isHeld: false, mayBeOnItsWay: false }))
}

/** When each message of `s` and `notes` ends by its own time, and each Cancel on a reply to a choice. */
const messageEnds = ({ lastActions }: Session, notes: ViewInputs['notes']): number[] => [
  ...messageDueTimes(lastActions, notes),
  ...Object.entries(lastActions).flatMap(([id, last]) => (isChoiceId(id) ? [cancelEndsAt(last)] : [])),
]

/**
 * A key that is the same for two inputs only when a view reads them alike. It holds every input whole but three. Of
 * `shownSince` and `timesAway`, a view reads only which of `times` the person saw pass, and whether the first is null
 * while a message is held. It also reads which changes of `stopsWork` came after the person did.
 * `listInput` keeps a row closed at a time they saw in place, or a note that ended then, and a choice made then off the
 * page. It also keeps the space of the Cancel of a message on its way, and what `messageEnds` times, when the person used
 * the list as its time ended. With none of these a view reads none of it. The key also holds when the person moved on from
 * the note of `s` under the look.
 */
export function viewInputsKey(
  { holds, notes: rowNotes }: ViewInputs,
  times: readonly PlacingTime[],
  s: Session,
): string {
  const { shownSince, timesAway, listInput, ...whole } = holds
  const notes = [rowNotes, readUnderLook(s, holds)?.at ?? null]
  const cameAt = lastCameAt(holds)
  const wordChanges = s.ledger.items.flatMap(i => i.stopsWorkChangedAt ?? []).filter(at => isShownSince(at, cameAt))
  const isUsedAt = (at: number) => listInput !== null && listInput.since <= at && at < listInput.last + FOLD_QUIET_MS
  const readsInput = times.some(t => t.mayBeOnItsWay) || messageEnds(s, rowNotes).some(isUsedAt)
  const sendInput = readsInput ? [listInput] : []
  if (shownSince === null) return JSON.stringify([whole, notes, false, wordChanges, ...sendInput])

  let isCancelShown = false
  let firstSeen: number | null = null
  const unseen: number[] = []
  for (const { at, isHeld } of times) {
    isCancelShown ||= isHeld
    if (!isShownSince(at, shownSince)) continue
    if (!isSeenAt(at, holds)) unseen.push(at)
    else if (firstSeen === null || at < firstSeen) firstSeen = at
  }
  if (firstSeen === null) return JSON.stringify([whole, notes, isCancelShown, wordChanges, ...sendInput])
  const laterUnseen = unseen.filter(at => at > firstSeen)

  return JSON.stringify([whole, notes, isCancelShown, wordChanges, firstSeen, laterUnseen, listInput])
}
