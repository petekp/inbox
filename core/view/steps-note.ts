import type { Absence, AwayAnswer, AwaySentence, SessionStatus } from '../../types'
import {
  AWAY_CALL_LIMIT_MS,
  cameBackAt,
  coveredTo,
  hasAwayCallFailed,
  hasUncoveredChange,
  isAwayCallRunning,
  isReturnCallLeft,
  movedAt,
  newSince,
  workCited,
} from '../domain/away-note'
import { currentSentences, sentenceStatus } from '../domain/away-sentences'
import type { ShownAbsence } from './shown-absence'
import { SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'

export const NOTE_ID = 'since-you-left'

const AWAY_TEXT = 'While you were away'

/** Said under sentences when work changed after they were written, or when a sentence of the same answer was dropped. */
const LATER_TEXT = 'Not every change is covered here.'

/** What the person can use now, what comes next for them or what went wrong. The mark is ✓ only once they have its work. */
export type NoteSentence = { id: string; mark: string; tone: StatusTone; text: string }

/**
 * At most three sentences on what changed while the person was away. It opens by itself until they have read it, and then
 * folds to its title until `core/domain/presence.ts:noteEndsAt`. Sentences that arrive under a look wait folded until the
 * next one. While the title says it all, `isEmpty` holds and there is nothing to open.
 * `foldId` names one absence and one of those forms, so a press on one never folds or opens the next.
 */
export type StepsNote = {
  id: typeof NOTE_ID
  title: string
  isOpenAtFirst: boolean
  foldId: string
  isEmpty: boolean
  sentences: NoteSentence[]
  /** Muted, under the sentences. */
  later: string | null
  /** From when on the steps mark what changed, as this note tells of it. */
  awaySince: number
  /** When the note ends, or null while nothing has set that. */
  endsAt: number | null
}

/** Whether the note is open. A press on its title adds its `foldId` to the folds that differ from how they start. */
export const isNoteOpen = (note: StepsNote, isUnfolded: (id: string) => boolean): boolean =>
  !note.isEmpty && note.isOpenAtFirst !== isUnfolded(note.foldId)

/** What the note says of the changes in `absence`. `isArrived` holds for sentences that came under the look. */
type Told = { title: string; sentences: AwaySentence[]; later: string | null; isArrived: boolean }

const SUMMING_UP_TEXT = 'Summing up what you missed…'
const FAILED_TEXT = "Couldn't sum up what you missed."

/** What there is to say of the changes in `absence`, or null when nothing changed that matters to the person. */
function toldOf(o: SessionStatus, absence: Absence, now: number): Told | null {
  const { note } = absence
  const since = newSince(absence)
  const isNewWork = (id: string) => {
    const work = workCited(o, id)
    return work !== undefined && movedAt(work) > since
  }
  /** The sentences that are still true, without those that tell only of work the person has read about. */
  const newOf = (answer: AwayAnswer | null | undefined) =>
    currentSentences(answer, o).filter(x => since === absence.at || x.cites.some(isNewWork))
  const titled = (title: string): Told => ({ title, sentences: [], later: null, isArrived: false })
  const hasMore = (answer: AwayAnswer | null | undefined) => hasUncoveredChange(o, absence, coveredTo(answer), now)
  const laterOf = (answer: AwayAnswer | null | undefined) => (hasMore(answer) || answer?.isPartial ? LATER_TEXT : null)
  /** What the person has read already, while no sentence covers what changed since. */
  const readOf = (answer: AwayAnswer | null | undefined): Told | null => {
    const sentences = hasMore(answer) ? currentSentences(answer, o) : []
    return sentences.length === 0 ? null : { title: AWAY_TEXT, sentences, later: LATER_TEXT, isArrived: false }
  }
  const said = newOf(note?.answer)
  if (said.length > 0) return { title: AWAY_TEXT, sentences: said, later: laterOf(note?.answer), isArrived: false }
  if (isAwayCallRunning(note, now)) return titled(SUMMING_UP_TEXT)
  const arrived = newOf(note?.held)
  if (arrived.length > 0) return { title: AWAY_TEXT, sentences: arrived, later: laterOf(note?.held), isArrived: true }
  const newest = note?.held ?? note?.answer
  if (!hasMore(newest)) return null
  const hasFailed = hasAwayCallFailed(note, now)
  if (absence.read !== null) return hasFailed ? titled(FAILED_TEXT) : readOf(newest)
  const cameAt = cameBackAt(absence, o.look ? [o.look.startedAt] : [])
  const isCallLeft = isReturnCallLeft(note?.call ?? null, cameAt, now)
  const isCallComing = isCallLeft && now - (cameAt ?? now) < AWAY_CALL_LIMIT_MS
  if (isCallComing) return titled(SUMMING_UP_TEXT)

  return isCallLeft || hasFailed ? titled(FAILED_TEXT) : readOf(newest)
}

/** The page's note on `absence`, or null when there is nothing to say of it. */
export function stepsNote(o: SessionStatus, absence: ShownAbsence | null, now: number): StepsNote | null {
  const told = absence && toldOf(o, absence, now)
  if (absence === null || told === null) return null
  const { title, sentences, later, isArrived } = told
  const isUnread = absence.read === null
  const unreadForm = isArrived ? 'arrived' : 'new'

  return {
    id: NOTE_ID,
    title,
    isOpenAtFirst: isUnread && !isArrived,
    foldId: `${NOTE_ID} ${absence.at} ${isUnread ? unreadForm : 'read'}`,
    isEmpty: sentences.length === 0,
    sentences: sentences.map((x, n) => {
      const { mark, tone } = SUBJECT_MARKS[sentenceStatus(x, o)]
      return { id: `said-${n + 1}`, mark, tone, text: x.text }
    }),
    later,
    awaySince: newSince(absence),
    endsAt: absence.endsAt,
  }
}
