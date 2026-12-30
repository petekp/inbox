import type { Absence, AwayAnswer, AwaySentence, Decision, Session, SessionStatus } from '../../types'
import {
  AWAY_CALL_LIMIT_MS,
  cameBackAt,
  hasAwayCallFailed,
  hasUncoveredChange,
  isAwayCallRunning,
  isReturnCallLeft,
  movedAt,
  newSince,
  workCited,
} from '../domain/away-note'
import { currentSentences, sentenceStatus } from '../domain/away-sentences'
import { choiceId, shownChoices } from '../domain/choices'
import type { NoteSubject } from './note-choices'
import type { ShownAbsence } from './shown-absence'
import { choiceReply } from './choice-reply'
import type { ChoiceReply } from './choice-reply'
import { SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'

export const NOTE_ID = 'since-you-left'

const AWAY_TEXT = 'While you were away'

/** The heading over the choices the agent made alone, and the title of a note that tells of no absence. */
const DECIDED_TEXT = 'Decided without you'

/** The person's replies to the choices. `choices` are the ids of those the page keeps for one, as `repliedChoices` gives them. */
type NoteReplies = Pick<Session, 'lastActions' | 'sent'> & { choices: ReadonlySet<string> }

const REPLY_FORM = ' reply '

/** The fold a read note goes back to, for `foldId` of the form it takes while the person replies in it. Null for any other fold. */
export function readFoldOfReply(foldId: string): string | null {
  const at = foldId.startsWith(`${NOTE_ID} `) ? foldId.indexOf(REPLY_FORM) : -1

  return at < 0 ? null : `${foldId.slice(0, at)} read`
}

/** Said under sentences when work changed after they were written, or when a sentence of the same answer was dropped. */
const LATER_TEXT = 'Not every change is covered here.'

/** What the person can use now, what comes next for them or what went wrong. The mark is ✓ only once they have its work. */
export type NoteSentence = { id: string; mark: string; tone: StatusTone; text: string }

/** A choice the agent made alone. `why` is its reason, which follows the text muted. `id` is the row a reply names. */
export type NoteChoice = { id: string; text: string; why: string | null; reply: ChoiceReply }

/**
 * At most three sentences on what changed while the person was away, and every choice the agent made alone. It opens by
 * itself until they have read it, and then folds to its title until `core/domain/presence.ts:noteEndsAt`. While they
 * reply to a choice in it, it opens by itself too. Sentences that arrive under a look wait folded until the next one.
 * While the title says it all, `isEmpty` holds and there is nothing to open.
 * `foldId` names one absence and one of those forms, so a press on one never folds or opens the next.
 * `decidedTitle` is the heading over the choices, or null when there are none or the note's own title says it.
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
  decidedTitle: string | null
  decided: NoteChoice[]
  /** From when on the steps mark what changed, as this note tells of it. Null when the note tells of no absence. */
  awaySince: number | null
  /**
   * The time a look draws the note as of while it holds it, as `noteSubject` says, else when the note ends, or null
   * while nothing has set that.
   */
  endsAt: number | null
}

const asSentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/** Whether the note is open. A press on its title adds its `foldId` to the folds that differ from how they start. */
export const isNoteOpen = (note: StepsNote, isUnfolded: (id: string) => boolean): boolean =>
  !note.isEmpty && note.isOpenAtFirst !== isUnfolded(note.foldId)

const choicesOf = (decided: readonly Decision[], now: number, replies: NoteReplies): NoteChoice[] =>
  [...decided]
    .sort((x, y) => y.at - x.at)
    .map(d => {
      const id = choiceId(d)

      return {
        id,
        text: asSentence(d.what),
        why: d.why === '' ? null : asSentence(d.why),
        reply: choiceReply(id, replies, now),
      }
    })

/** The choices the note can show, which of them the person has not seen, and which it keeps for their reply. */
type NoteChoices = { shown: Decision[]; unseen: Decision[]; replied: Decision[] }

function noteChoices(
  o: SessionStatus,
  { isUnseen, isReplyKept, keptSince }: NoteSubject,
  { choices }: NoteReplies,
): NoteChoices {
  const isReplied = (d: Decision) => choices.has(choiceId(d)) || isReplyKept(d)
  const isMadeInTime = (d: Decision) => keptSince === null || d.at <= keptSince
  const drawable = (o.decided ?? []).filter(d => isMadeInTime(d) || isReplied(d))
  const shown = shownChoices(drawable, choices)

  return { shown, unseen: shown.filter(isUnseen), replied: shown.filter(isReplied) }
}

/** The note for the `open` choices, while no absence has a note to hold them. */
function choicesNote(
  open: readonly Decision[],
  keptSince: number | null,
  now: number,
  replies: NoteReplies,
): StepsNote | null {
  if (open.length === 0) return null

  return {
    id: NOTE_ID,
    title: DECIDED_TEXT,
    isOpenAtFirst: true,
    foldId: `${NOTE_ID} choices ${Math.max(...open.map(d => d.at))}`,
    isEmpty: false,
    sentences: [],
    later: null,
    decidedTitle: null,
    decided: choicesOf(open, now, replies),
    awaySince: null,
    endsAt: keptSince,
  }
}

/**
 * The page's note, or null when it has nothing to say. A choice the agent made alone shows until the person has seen
 * it, however short their absence. The rest waits for an absence. A choice kept for their reply shows beside whatever
 * the note holds, and changes nothing else in it.
 */
export function stepsNote(o: SessionStatus, subject: NoteSubject, now: number, replies: NoteReplies): StepsNote | null {
  const { absence, keptSince } = subject
  const choices = noteChoices(o, subject, replies)
  const { shown, unseen, replied } = choices
  const isAbsenceUnread = absence !== null && absence.read === null
  const isChoiceFirst = !isAbsenceUnread && unseen.length > 0
  const absent = absence === null || isChoiceFirst ? null : absenceNote(o, absence, choices, keptSince, now, replies)

  return (
    absent ??
    choicesNote(
      shown.filter(d => unseen.includes(d) || replied.includes(d)),
      keptSince,
      now,
      replies,
    )
  )
}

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
  const hasMore = (answer: AwayAnswer | null | undefined) => hasUncoveredChange(o, absence, answer?.coversTo, now)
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

/** The note for `absence`, or null when there is nothing to say of it and the agent decided nothing in it. */
function absenceNote(
  o: SessionStatus,
  absence: ShownAbsence,
  { shown, unseen, replied }: NoteChoices,
  keptSince: number | null,
  now: number,
  replies: NoteReplies,
): StepsNote | null {
  const since = newSince(absence)
  const isInAbsence = (at: number) => at > since && at <= (absence.endedAt ?? now)
  const decided = choicesOf(
    shown.filter(d => isInAbsence(d.at) || unseen.includes(d) || replied.includes(d)),
    now,
    replies,
  )
  const told = toldOf(o, absence, now)
  if (told === null && decided.length === 0) return null
  const { title, sentences, later, isArrived } = told ?? {
    title: AWAY_TEXT,
    sentences: [],
    later: null,
    isArrived: false,
  }
  const isUnread = absence.read === null
  const readForm = replied.length === 0 ? 'read' : `${REPLY_FORM.trim()} ${replied.map(choiceId).join(' ')}`
  const unreadForm = isArrived ? 'arrived' : 'new'

  return {
    id: NOTE_ID,
    title,
    isOpenAtFirst: (isUnread && !isArrived) || replied.length > 0,
    foldId: `${NOTE_ID} ${absence.at} ${isUnread ? unreadForm : readForm}`,
    isEmpty: sentences.length + decided.length === 0,
    sentences: sentences.map((x, n) => {
      const { mark, tone } = SUBJECT_MARKS[sentenceStatus(x, o)]
      return { id: `said-${n + 1}`, mark, tone, text: x.text }
    }),
    later,
    decidedTitle: decided.length === 0 ? null : DECIDED_TEXT,
    decided,
    awaySince: since,
    endsAt: keptSince ?? absence.endsAt,
  }
}
