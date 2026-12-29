import type { Absence, AwayAnswer, AwaySentence, Decision, Session, SessionStatus } from '../../types'
import {
  AWAY_CALL_LIMIT_MS,
  cameBackAt,
  hasAwayCallFailed,
  hasUncoveredChange,
  isAwayCallRunning,
  isReturnCallLeft,
} from '../domain/away-note'
import { currentSentences, isWorkLeftOut, sentenceStatus } from '../domain/away-sentences'
import { choiceId, keptChoices } from '../domain/choices'
import { choiceReply } from './choice-reply'
import type { ChoiceReply } from './choice-reply'
import { SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import { momentText } from './moment-text'

export const NOTE_ID = 'since-you-left'

/** The heading over the choices the agent made alone, and the title of a note that holds nothing else. */
const DECIDED_TEXT = 'Decided without you'

/** The person's replies to the choices. `choices` are the ids of those the page keeps for one, as `repliedChoices` gives them. */
type NoteReplies = Pick<Session, 'lastActions' | 'sent'> & { choices: ReadonlySet<string> }

const REPLY_FORM = ' reply '

/** The fold a read note goes back to, for `foldId` of the form it takes while the person replies in it. Null for any other fold. */
export function readFoldOfReply(foldId: string): string | null {
  const at = foldId.startsWith(`${NOTE_ID} `) ? foldId.indexOf(REPLY_FORM) : -1

  return at < 0 ? null : `${foldId.slice(0, at)} read`
}

/** Said under sentences that leave out work which changed after they were written, or whose own sentence was dropped. */
const LATER_TEXT = "Later changes aren't covered yet."

/** What the person can use now, what comes next for them or what went wrong. The mark is the one its work has. */
export type NoteSentence = { id: string; mark: string; tone: StatusTone; text: string }

/** A choice the agent made alone. `why` is its reason, which follows the text muted. `id` is the row a reply names. */
export type NoteChoice = { id: string; text: string; why: string | null; reply: ChoiceReply }

/**
 * At most three sentences on what changed while the person was away, and every choice the agent made alone. It opens by
 * itself until they have read it, and then folds to its title. While they reply to a choice in it, it opens by itself
 * too. Sentences that arrive under a look wait folded until the next one. While the title says it all, `isEmpty` holds
 * and there is nothing to open.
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
function noteChoices(o: SessionStatus, { choices }: NoteReplies) {
  const shown = keptChoices(o.decided ?? [], choices)
  const seenAt = o.decidedSeenAt ?? -Infinity

  return {
    shown,
    unseen: shown.filter(d => d.at > seenAt),
    replied: shown.filter(d => choices.has(choiceId(d))),
  }
}

/** The note for the `open` choices, while no absence has a note to hold them. */
function choicesNote(open: readonly Decision[], now: number, replies: NoteReplies): StepsNote | null {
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
  }
}

/**
 * The page's note, or null when it has nothing to say. A choice the agent made alone shows until the person has seen
 * it, however short their absence. The rest waits for an absence. A choice kept for their reply shows beside whatever
 * the note holds, and changes nothing else in it.
 */
export function stepsNote(
  o: SessionStatus,
  absence: Absence | null,
  now: number,
  replies: NoteReplies,
): StepsNote | null {
  const { shown, unseen, replied } = noteChoices(o, replies)
  const isAbsenceUnread = absence !== null && absence.read === null
  const isChoiceFirst = !isAbsenceUnread && unseen.length > 0
  const absent = absence === null || isChoiceFirst ? null : absenceNote(o, absence, now, replies)

  return (
    absent ??
    choicesNote(
      shown.filter(d => unseen.includes(d) || replied.includes(d)),
      now,
      replies,
    )
  )
}

/** What the note says of the changes in `absence`. `isArrived` holds for sentences that came under the look. */
type Told = { title: string; sentences: AwaySentence[]; later: string | null; isArrived: boolean }

/** What there is to say of the changes in `absence`, or null when nothing changed that matters to the person. */
function toldOf(o: SessionStatus, absence: Absence, now: number): Told | null {
  const { note } = absence
  const when = momentText(absence.at, now)
  const titled = (title: string): Told => ({ title, sentences: [], later: null, isArrived: false })
  const hasMore = (answer: AwayAnswer | null | undefined) => hasUncoveredChange(o, absence, answer?.coversTo, now)
  const laterOf = (answer: AwayAnswer | null | undefined, sentences: AwaySentence[]) =>
    hasMore(answer) || isWorkLeftOut(answer, sentences) ? LATER_TEXT : null
  const said = currentSentences(note?.answer, o)
  if (said.length > 0)
    return {
      title: `Since ${when}`,
      sentences: said,
      later: laterOf(note?.answer, said),
      isArrived: false,
    }
  if (isAwayCallRunning(note, now)) return titled(`Summing up what changed since ${when}…`)
  const arrived = currentSentences(note?.held, o)
  if (arrived.length > 0)
    return {
      title: `Since ${when}`,
      sentences: arrived,
      later: laterOf(note?.held, arrived),
      isArrived: true,
    }
  if (absence.read !== null) return null
  if (!hasMore(note?.held ?? note?.answer)) return note?.held ? titled(`Nothing you need to know since ${when}.`) : null
  const cameAt = cameBackAt(absence, o.look ? [o.look.startedAt] : [])
  const isCallLeft = isReturnCallLeft(note?.call ?? null, cameAt, now)
  const isCallComing = isCallLeft && now - (cameAt ?? now) < AWAY_CALL_LIMIT_MS
  if (isCallComing) return titled(`Summing up what changed since ${when}…`)
  if (isCallLeft || hasAwayCallFailed(note, now)) return titled(`Couldn't sum up what changed since ${when}.`)

  return titled(`What changed since ${when} isn't covered yet.`)
}

/** The note for `absence`, or null when there is nothing to say of it and the agent decided nothing in it. */
function absenceNote(o: SessionStatus, absence: Absence, now: number, replies: NoteReplies): StepsNote | null {
  const until = absence.read?.at ?? now
  const isInAbsence = (at: number) => at > absence.at && at <= until
  const { shown, unseen, replied } = noteChoices(o, replies)
  const decided = choicesOf(
    shown.filter(d => isInAbsence(d.at) || unseen.includes(d) || replied.includes(d)),
    now,
    replies,
  )
  const told = toldOf(o, absence, now)
  if (told === null && decided.length === 0) return null
  const { title, sentences, later, isArrived } = told ?? {
    title: `Since ${momentText(absence.at, now)}`,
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
  }
}
