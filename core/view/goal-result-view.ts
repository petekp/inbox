// What Status shows of what a met goal made: its picture, and the button that opens the thing itself.

import type { GoalResult, LastAction, SessionStatus } from '../../types'
import { GOAL_RESULT_ID, NOTHING_ANSWERS, resultOpening, shownResult } from '../domain/goal-result'
import type { ResultOpening } from '../domain/goal-result'
import { pressesOf } from '../domain/kept-presses'
import type { OtherMachine } from '../domain/other-machine'
import { isAppLink, linkName } from '../domain/step-forms'
import { clipLabel } from '../domain/text'
import { feedbackOf, feedbackText, isFailure, isPressOut } from './feedback'
import type { Feedback, FeedbackTone } from './feedback'
import type { PressTurns } from './message-ends'
import { RESULT_BOX_MIN_PT, RESULT_PICTURE_MAX_HEIGHT_PT } from './layout'
import type { StatusKey } from './status-keys'

export type GoalResultView = {
  id: typeof GOAL_RESULT_ID
  /** When the agent gave it. A picture given again under the same path is another picture. */
  givenAt: number
  /** What a press opens: the thing itself, or its picture where the thing can't open. */
  opens: ResultOpening['is']
  /** What the button calls that, before, during and after the press. */
  words: ResultWords
  /** The picture's file on the session's computer and its size, or null when the button stands alone. */
  picture: GoalResult['picture']
  /** The one button, which the whole picture presses. Its label says how the last press went. */
  key: StatusKey
  /** What the press opens in this look, for a look that runs its own opens. */
  effects: ResultOpening['effect'][]
  /** Why the last press opened nothing, under the picture. */
  note: { text: string; tone: FeedbackTone } | null
}

type ResultWords = { open: string; opening: string; opened: string }

export const OPEN_WORDS: ResultWords = { open: 'Open', opening: 'Opening…', opened: '✓ Opened' }
export const OPEN_PICTURE_WORDS: ResultWords = { ...OPEN_WORDS, open: 'Open picture' }
const FINDER_WORDS: ResultWords = { open: 'Show in Finder', opening: 'Showing…', opened: '✓ Shown in Finder' }
const STARTING_RESULT = 'Starting…'

/** The longest app name that fits a small picture's box, as in "Open System Settings again". */
const APP_NAME_CHARS = 16

/** What the button calls the open of `result`: a link that starts an app names it, since the picture does not. */
function wordsFor({ open, isShownInFinder }: GoalResult, is: ResultOpening['is']): ResultWords {
  if (is === 'picture') return OPEN_PICTURE_WORDS
  if (isShownInFinder) return FINDER_WORDS

  return isAppLink(open) ? { ...OPEN_WORDS, open: `Open ${clipLabel(linkName(open), APP_NAME_CHARS)}` } : OPEN_WORDS
}

/** Whether an open found no server, so the agent is being asked to start it. */
const isSilent = (f: Feedback | null): boolean =>
  f?.is === 'local' && f.result.parts.some(p => p.error === NOTHING_ANSWERS)

/** What the button reads after its last press went as `f` says, or null while it reads as it did before any press. */
function pressedLabel(f: Feedback | null, { open, opening, opened }: ResultWords): string | null {
  if (f === null || f.is === 'done') return `${open} again`
  if (f.is === 'working' || f.is === 'sending' || f.is === 'queued' || isSilent(f)) return STARTING_RESULT
  if (f.is !== 'local' || f.result.state === 'failed') return null

  return f.result.state === 'pending' ? opening : opened
}

/** The button and the note under it, from `f`, how its last press went, or undefined when nothing pressed it. */
export function resultKey(words: ResultWords, f: Feedback | null | undefined): Pick<GoalResultView, 'key' | 'note'> {
  const isOut = f != null && (isPressOut(f) || isSilent(f)) && f.is !== 'unconfirmed'
  const isNoted = f != null && !isSilent(f) && (isFailure(f) || f.is === 'unconfirmed')

  return {
    key: {
      press: { action: 'open-result' },
      label: (f === undefined ? null : pressedLabel(f, words)) ?? words.open,
      outLabel: words.opening,
      hotkey: 'o',
      kind: 'local',
      emphasis: 'primary',
      ...(isOut ? { isOut: true as const } : {}),
    },
    note: isNoted ? { text: feedbackText(f, 'codex'), tone: isFailure(f) ? 'error' : 'muted' } : null,
  }
}

/** Whether `last` was a press on `result` itself, or still has the agent starting it again. An earlier result's press is over. */
function isPressOf(last: LastAction, result: GoalResult, f: Feedback | null): boolean {
  const pressedAt = Math.max(...pressesOf(last).map(p => p.at))

  return pressedAt >= result.at || (f !== null && f.is !== 'local' && isPressOut(f))
}

/** What the page of a session with Status `o` shows of what its met goal made, or null when there is nothing to open. */
export function goalResultView(
  o: SessionStatus | null,
  last: LastAction | undefined,
  turns: PressTurns,
  now: number,
  there: OtherMachine | null,
): GoalResultView | null {
  const result = shownResult(o)
  const opening = result && resultOpening(result, there)
  if (result === null || opening === null) return null
  const f = last && feedbackOf(GOAL_RESULT_ID, last, undefined, turns, now)
  const words = wordsFor(result, opening.is)
  const pressed = last && f !== undefined && isPressOf(last, result, f) ? f : undefined

  return {
    id: GOAL_RESULT_ID,
    givenAt: result.at,
    opens: opening.is,
    words,
    picture: result.picture,
    effects: [opening.effect],
    ...resultKey(words, pressed),
  }
}

type Size = { width: number; height: number }

/**
 * The size a picture draws at in a column `room` points wide, whole and in its own shape, and the box around it. It
 * never draws larger than one point for each of its pixels.
 */
export function resultPictureFit({ width, height }: Size, room: number): { box: Size; picture: Size } {
  const scale = Math.min(1, room / width, RESULT_PICTURE_MAX_HEIGHT_PT / height)
  const drawnWidth = Math.round(width * scale)
  const picture = { width: drawnWidth, height: (drawnWidth * height) / width }

  return {
    box: {
      width: Math.min(room, Math.max(picture.width, RESULT_BOX_MIN_PT.width)),
      height: Math.max(picture.height, RESULT_BOX_MIN_PT.height),
    },
    picture,
  }
}
