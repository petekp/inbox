import type { Absence, SessionStatus } from '../../types'
import { stepChanges } from '../domain/step-changes'
import type { StepChanges } from '../domain/step-changes'
import { isOpen } from '../domain/status-limits'
import { momentText } from './moment-text'
import { namedList } from './status-page-parts'

const NOTE_ID = 'since-you-left'
export const WHAT_CHANGED_TEXT = 'What changed'

/**
 * What changed while the person was away. It opens by itself until they have read it, and then folds to its title.
 * `foldId` names one absence and one of those two forms, so a press on one never folds or opens the next.
 */
export type StepsNote = {
  id: typeof NOTE_ID
  title: string
  isOpenAtFirst: boolean
  foldId: string
  changed: string
}

/** Whether the note is open. A press on its title adds its `foldId` to the folds that differ from how they start. */
export const isNoteOpen = (note: StepsNote, isUnfolded: (id: string) => boolean): boolean =>
  note.isOpenAtFirst !== isUnfolded(note.foldId)

/** The note for `absence`, or null when nothing changed in it. */
export function stepsNote(o: SessionStatus, absence: Absence, now: number): StepsNote | null {
  const until = absence.read?.at ?? now
  const isInAbsence = (at: number | null) => at !== null && at > absence.at && at <= until
  const milestones = o.goal && !o.goal.isAwaitingMilestones ? o.milestones : []
  const openStepIds = new Set(milestones.filter(isOpen).map(m => m.id))
  const stepIds = new Set(milestones.map(m => m.id))
  const closedAs = (status: 'done' | 'dropped') =>
    milestones.filter(m => m.status === status && isInAbsence(m.closedAt)).map(m => m.name)
  const steps: StepChanges = stepChanges(o, absence, now) ?? {
    finished: closedAs('done'),
    dropped: closedAs('dropped'),
    added: [],
    reopened: [],
    addedAndFinished: [],
  }
  const finishedWork = o.subjects.filter(x => x.into === null && x.status === 'done' && isInAbsence(x.closedAt))
  const towardSteps = finishedWork.filter(x => openStepIds.has(o.serves[x.id] ?? '')).map(x => x.name)
  const outside = finishedWork.filter(x => !stepIds.has(o.serves[x.id] ?? '')).map(x => x.name)
  const lists: [string, string[]][] = [
    ['Finished', steps.finished],
    ['Dropped', steps.dropped],
    ['Added', steps.added],
    ['Added and finished', steps.addedAndFinished],
    ['Opened again', steps.reopened],
    ['Finished for a step still open', towardSteps],
    [o.goal === null ? 'Finished' : 'Finished outside the goal', outside],
  ]
  const sentences = lists.flatMap(([label, names]) => (names.length > 0 ? [`${label}: ${namedList(names)}.`] : []))
  if (sentences.length === 0) return null

  return {
    id: NOTE_ID,
    title: `Since ${momentText(absence.at, now)}`,
    isOpenAtFirst: absence.read === null,
    foldId: `${NOTE_ID} ${absence.at} ${absence.read === null ? 'new' : 'read'}`,
    changed: sentences.join(' '),
  }
}
