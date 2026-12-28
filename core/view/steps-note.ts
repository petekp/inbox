import type { Absence, Milestone, Session, SessionStatus, Subject } from '../../types'
import { choiceId } from '../domain/choices'
import { idNumber } from '../domain/ledger-close'
import { stepChanges } from '../domain/step-changes'
import type { StepChanges } from '../domain/step-changes'
import { choiceReply } from './choice-reply'
import type { ChoiceReply } from './choice-reply'
import { SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import { momentText } from './moment-text'
import { isNamedLikeStep, stepName } from './steps-holds'

const NOTE_ID = 'since-you-left'

/** The heading over the choices the agent made alone. */
export const DECIDED_TEXT = 'Decided without you'

/** The mark a step or a piece of work has on the page. */
type NoteMark = { mark: string; tone: StatusTone }

/** Between a change's name and its word. It never breaks, so the word stays on the line of the name's last word. */
export const CHANGE_WORD_GAP = '\u00a0\u00a0'

/** One change, on a line of its own. `word` follows the name, muted, and says what the mark does not. */
export type NoteChange = NoteMark & { id: string; name: string; word: string | null }

/** A choice the agent made alone. `why` is its reason, which follows the text muted. `id` is the row a reply names. */
export type NoteChoice = { id: string; text: string; why: string | null; reply: ChoiceReply }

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

/** When work or a step took the status it has. Finished work that is dropped later keeps the time it finished as `closedAt`. */
const movedAt = (x: Milestone | Subject): number => (x.status === 'dropped' ? x.changedAt : (x.closedAt ?? x.changedAt))

const newestFirst = <T extends Milestone | Subject>(all: readonly T[]): T[] =>
  [...all].sort((x, y) => movedAt(y) - movedAt(x))

/**
 * The note for `absence`, or null when nothing changed and the agent decided nothing in it. `stepMarks` holds the
 * mark each open step has on the page, and `presses` the replies the person sent on its choices.
 */
export function stepsNote(
  o: SessionStatus,
  absence: Absence,
  now: number,
  stepMarks: ReadonlyMap<string, NoteMark>,
  presses: Pick<Session, 'lastActions' | 'sent'>,
): StepsNote | null {
  const until = absence.read?.at ?? now
  const isInAbsence = (at: number) => at > absence.at && at <= until
  const milestones = o.goal && !o.goal.isAwaitingMilestones ? o.milestones : []
  const closedAs = <T extends Milestone | Subject>(all: readonly T[], status: 'done' | 'dropped') =>
    all.filter(x => x.status === status && isInAbsence(movedAt(x)))
  const steps: StepChanges = stepChanges(o, absence, now) ?? {
    finished: closedAs(milestones, 'done'),
    dropped: closedAs(milestones, 'dropped'),
    added: [],
    reopened: [],
  }
  const closedSteps = [...steps.finished, ...steps.dropped]
  const listedSteps = [...closedSteps, ...steps.added, ...steps.reopened]
  const work = o.subjects.filter(x => {
    const isSaidByStep = closedSteps.some(m => m.id === o.serves[x.id]) || listedSteps.some(m => isNamedLikeStep(m, x))
    return x.into === null && !isSaidByStep
  })
  const lineOf = ({ id, name }: Milestone | Subject, { mark, tone }: NoteMark, word: string | null): NoteChange => ({
    id,
    mark,
    tone,
    name,
    word,
  })
  const openMarkOf = (m: Milestone) => stepMarks.get(m.id) ?? SUBJECT_MARKS.queued
  const openLineOf = (m: Milestone, word: string) => lineOf({ ...m, name: stepName(m) }, openMarkOf(m), word)
  const added = [...steps.added].sort((x, y) => idNumber(y.id) - idNumber(x.id))
  const changes = [
    ...newestFirst([...steps.finished, ...closedAs(work, 'done')]).map(x => lineOf(x, SUBJECT_MARKS.done, null)),
    ...newestFirst([...steps.dropped, ...closedAs(work, 'dropped')]).map(x =>
      lineOf(x, SUBJECT_MARKS.dropped, 'dropped'),
    ),
    ...added.map(m => openLineOf(m, 'added')),
    ...newestFirst(steps.reopened).map(m => openLineOf(m, 'reopened')),
  ]
  const decided = (o.decided ?? [])
    .filter(d => isInAbsence(d.at))
    .sort((x, y) => y.at - x.at)
    .map(d => {
      const id = choiceId(d)

      return {
        id,
        text: asSentence(d.what),
        why: d.why === '' ? null : asSentence(d.why),
        reply: choiceReply(id, presses, now),
      }
    })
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
