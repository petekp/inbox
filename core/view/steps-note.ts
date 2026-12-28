import type { Absence, Milestone, SessionStatus, Subject } from '../../types'
import { stepChanges } from '../domain/step-changes'
import type { StepChanges } from '../domain/step-changes'
import { SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import { momentText } from './moment-text'
import { isNamedLikeStep } from './steps-holds'

const NOTE_ID = 'since-you-left'

/** The heading over the choices the agent made alone. */
export const DECIDED_TEXT = 'Decided without you'

/** The mark a step or a piece of work has on the page. */
type NoteMark = { mark: string; tone: StatusTone }

/** Between a change's name and its word. It never breaks, so the word stays on the line of the name's last word. */
export const CHANGE_WORD_GAP = '\u00a0\u00a0'

/** One change, on a line of its own. `word` follows the name, muted, and says what the mark does not. */
export type NoteChange = NoteMark & { id: string; name: string; word: string | null }

/** A choice the agent made alone. `why` is its reason, which follows the text muted. */
export type NoteChoice = { id: string; text: string; why: string | null }

/**
 * Every change, and every choice the agent made alone, while the person was away. It opens by itself until they have
 * read it, and then folds to its title.
 * `foldId` names one absence and one of those two forms, so a press on one never folds or opens the next.
 */
export type StepsNote = {
  id: typeof NOTE_ID
  title: string
  isOpenAtFirst: boolean
  foldId: string
  changes: NoteChange[]
  decided: NoteChoice[]
}

const asSentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/** Whether the note is open. A press on its title adds its `foldId` to the folds that differ from how they start. */
export const isNoteOpen = (note: StepsNote, isUnfolded: (id: string) => boolean): boolean =>
  note.isOpenAtFirst !== isUnfolded(note.foldId)

const newestFirst = <T extends Milestone | Subject>(all: readonly T[]): T[] =>
  [...all].sort((x, y) => (y.closedAt ?? y.changedAt) - (x.closedAt ?? x.changedAt))

/**
 * The note for `absence`, or null when nothing changed and the agent decided nothing in it. `stepMarks` holds the
 * mark each open step has on the page.
 */
export function stepsNote(
  o: SessionStatus,
  absence: Absence,
  now: number,
  stepMarks: ReadonlyMap<string, NoteMark>,
): StepsNote | null {
  const until = absence.read?.at ?? now
  const isInAbsence = (at: number | null) => at !== null && at > absence.at && at <= until
  const milestones = o.goal && !o.goal.isAwaitingMilestones ? o.milestones : []
  const closedAs = <T extends Milestone | Subject>(all: readonly T[], status: 'done' | 'dropped') =>
    all.filter(x => x.status === status && isInAbsence(x.closedAt))
  const steps: StepChanges = stepChanges(o, absence, now) ?? {
    finished: closedAs(milestones, 'done'),
    dropped: closedAs(milestones, 'dropped'),
    added: [],
    reopened: [],
  }
  const closedStepIds = new Set([...steps.finished, ...steps.dropped].map(m => m.id))
  const work = o.subjects.filter(x => {
    const step = milestones.find(m => m.id === o.serves[x.id])
    const isSaidByStep = step !== undefined && (closedStepIds.has(step.id) || isNamedLikeStep(step, x))
    return x.into === null && !isSaidByStep
  })
  const lineOf = ({ id, name, status }: Milestone | Subject, word: string | null): NoteChange => {
    const { mark, tone } = stepMarks.get(id) ?? SUBJECT_MARKS[status]
    return { id, mark, tone, name, word }
  }
  const changes = [
    ...newestFirst([...steps.finished, ...closedAs(work, 'done')]).map(x => lineOf(x, null)),
    ...newestFirst([...steps.dropped, ...closedAs(work, 'dropped')]).map(x => lineOf(x, 'dropped')),
    ...newestFirst(steps.added).map(x => lineOf(x, 'added')),
    ...newestFirst(steps.reopened).map(x => lineOf(x, 'reopened')),
  ]
  const decided = (o.decided ?? [])
    .filter(d => isInAbsence(d.at))
    .sort((x, y) => y.at - x.at)
    .map(({ at, what, why }) => ({
      id: `decided ${at} ${what}`,
      text: asSentence(what),
      why: why === '' ? null : asSentence(why),
    }))
  if (changes.length === 0 && decided.length === 0) return null

  return {
    id: NOTE_ID,
    title: `Since ${momentText(absence.at, now)}`,
    isOpenAtFirst: absence.read === null,
    foldId: `${NOTE_ID} ${absence.at} ${absence.read === null ? 'new' : 'read'}`,
    changes,
    decided,
  }
}
