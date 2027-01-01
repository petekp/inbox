import type { Decision, Session } from '../../types'
import { CHOICE_KEPT_MS, choiceId, isChoiceId, shownChoices } from '../domain/choices'
import { choiceReply } from './choice-reply'
import type { ChoiceReply } from './choice-reply'
import { isHeldUnderHand } from './shown-absence'
import type { NoteHolds, NoteSource } from './shown-absence'
import { earliestOf } from './timing'

export const DECIDED_ID = 'decided-without-you'

const REPLY_FORM = ' reply '

/** The person's replies to the choices. `choices` are the ids of those the page keeps for one, as `repliedChoices` gives them. */
type ChoiceReplies = Pick<Session, 'lastActions' | 'sent'> & { choices: ReadonlySet<string> }

/** A fold that starts shut, or open while `isOpenAtFirst`. A press on it adds its `foldId` to the folds turned from how they start. */
type TurnedFold = { foldId: string; isOpenAtFirst: boolean }

/** A choice the agent made alone, on a line of its own. Open, it shows `why`, its reason, and the reply. `id` is the row a reply names. */
export type DecidedChoice = TurnedFold & { id: string; text: string; why: string | null; reply: ChoiceReply }

/**
 * The line that counts the choices the agent made alone, which opens to them, the newest first. It and each choice start
 * shut, except while the person replies to one: that choice and the line then take another `foldId`, which starts open.
 * `endsAt` is when a choice next leaves the page on the clock, or null while none will.
 */
export type DecidedLine = TurnedFold & {
  id: typeof DECIDED_ID
  text: string
  choices: DecidedChoice[]
  endsAt: number | null
}

/** Whether a fold of the line is open: the line itself, or one of its choices. */
export const isDecidedOpen = ({ foldId, isOpenAtFirst }: TurnedFold, isUnfolded: (id: string) => boolean): boolean =>
  isOpenAtFirst !== isUnfolded(foldId)

/** The fold `foldId` turns while no reply holds it open, or null when it is no fold of the line. */
function restingFoldOf(foldId: string): string | null {
  const at = foldId.indexOf(REPLY_FORM)
  const resting = at < 0 ? foldId : foldId.slice(0, at)

  return resting === DECIDED_ID || isChoiceId(resting) ? resting : null
}

/** Whether `foldId` is the line's fold or a choice's, in either form. */
export const isDecidedFold = (foldId: string): boolean => restingFoldOf(foldId) !== null

/** `unfolded` with the line's fold `resting` open, whatever form it has. One choice is open at a time. */
function withOpened(unfolded: readonly string[], resting: string): string[] {
  const isOtherChoice = (id: string) => isChoiceId(resting) && isChoiceId(id) && id !== resting

  return [...unfolded.filter(id => restingFoldOf(id) !== resting && !isOtherChoice(id)), resting]
}

/**
 * `unfolded` after a press turned `foldId`, which `isTurned` now says it holds, or null when it is no fold of the line. A
 * fold keeps the way the person left it when a reply to a choice begins or ends.
 */
export function withDecidedTurned(unfolded: readonly string[], foldId: string, isTurned: boolean): string[] | null {
  const resting = restingFoldOf(foldId)
  if (resting === null) return null
  const isResting = foldId === resting
  if (isResting === isTurned) return withOpened(unfolded, resting)

  return [...unfolded.filter(id => restingFoldOf(id) !== resting), ...(isResting ? [] : [foldId])]
}

/** `unfolded` with the line and its choices as they start, but for those the person shut while a reply held them open. */
export const withDecidedReset = (unfolded: readonly string[]): string[] =>
  unfolded.filter(id => restingFoldOf(id) !== id)

/** `unfolded` with the line open and its choices as they were, or with it and each choice no reply holds open shut. */
export const withDecidedFoldedAll = (unfolded: readonly string[], isOpening: boolean): string[] =>
  isOpening ? withOpened(unfolded, DECIDED_ID) : withDecidedReset(unfolded)

/** `unfolded` with choice `id` and the line open, as while the person writes a reply to it. */
export const withChoiceOpened = (unfolded: readonly string[], id: string): string[] =>
  withOpened(withOpened(unfolded, DECIDED_ID), id)

const turnedFold = (resting: string, replied: readonly DecidedReply[]): TurnedFold => ({
  foldId: [resting, ...(replied.length === 0 ? [] : [REPLY_FORM.trim(), ...replied.map(r => r.form)])].join(' '),
  isOpenAtFirst: replied.length > 0,
})

/** A choice the person replies to. One whose reply fails takes another `form`, so it opens again to say so. */
type DecidedReply = { id: string; form: string }

const asSentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/**
 * The line for the choices the agent made alone that still stand, or null with none. A choice leaves once the session
 * counts it as seen, and `CHOICE_KEPT_MS` after a look first showed the line with it. It stays while `isHeldUnderHand`
 * holds, and a choice made under the person's hand waits by the same rule, so the page moves only once they stop. One
 * the person replies to stays until they have seen how that ended.
 */
export function decidedLine(s: NoteSource, now: number, holds: NoteHolds, replies: ChoiceReplies): DecidedLine | null {
  const { decided = [], decidedSeenAt = -Infinity } = s.ledger.overview ?? {}
  const countedAt = (d: Decision) => d.seenAt ?? (d.at <= decidedSeenAt ? -Infinity : null)
  const leavesAt = (d: Decision) =>
    earliestOf([countedAt(d), d.lineSeenAt === undefined ? null : d.lineSeenAt + CHOICE_KEPT_MS])
  const isReplied = (d: Decision) => {
    const seenAt = s.lastActions[choiceId(d)]?.resultSeenAt
    const isResultKept = seenAt !== undefined && isHeldUnderHand(seenAt, now, holds)

    return replies.choices.has(choiceId(d)) || isResultKept
  }
  const isStanding = (d: Decision) => {
    const at = leavesAt(d)
    const isOver = at !== null && at <= now && !isHeldUnderHand(at, now, holds)

    return !isOver && !isHeldUnderHand(d.at, now, holds)
  }
  const shown = shownChoices(
    decided.filter(d => isReplied(d) || isStanding(d)),
    replies.choices,
  ).sort((x, y) => y.at - x.at)
  if (shown.length === 0) return null

  const replied = shown.flatMap((d): DecidedReply[] => {
    const id = choiceId(d)
    const isFailed = s.lastActions[id]?.delivery?.state === 'failed'

    return isReplied(d) ? [{ id, form: isFailed ? `${id}!` : id }] : []
  })
  const choices = shown.map((d): DecidedChoice => {
    const id = choiceId(d)

    return {
      ...turnedFold(
        id,
        replied.filter(r => r.id === id),
      ),
      id,
      text: d.what,
      why: d.why === '' ? null : asSentence(d.why),
      reply: choiceReply(id, replies, now),
    }
  })
  const ends = shown.map(leavesAt).filter(at => at !== null && at > now)

  return {
    ...turnedFold(DECIDED_ID, replied),
    id: DECIDED_ID,
    text: `${shown.length} decided without you`,
    choices,
    endsAt: earliestOf(ends),
  }
}
