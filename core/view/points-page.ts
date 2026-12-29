import type { Item, PointAnswer } from '../../types'
import {
  ALL_GOOD_LABEL,
  answeredText,
  givenAnswers,
  isOk,
  newAnswerCount,
  pointStates,
  removedComments,
  withRestOk,
} from '../domain/point-answers'
import type { PointAnswers, PointState } from '../domain/point-answers'
import { sameText } from '../domain/ask-words'
import { messages } from '../domain/press-messages'
import { openPointLabel } from '../domain/point-opens'
import { isPicture } from '../domain/point-pictures'
import { actionId } from '../domain/press-labels'
import type { RowPress } from '../domain/presses'
import { ANSWER_POINTS } from './action-plan'
import { feedbackText } from './feedback'
import { replyTooLongError } from './mcp-tab'
import { noteText } from './press-reducer'
import { allRows } from './rows'
import type { Look, RowView } from './rows'
import type { SessionView } from './session-view'
import { itemAsSent, unsentPointAnswers } from './ui-controller-sent-reply'
import type { PointsEvent, UiState } from './ui-controller-types'

export type PointView = {
  name: string
  /** Null on a comment whose point the agent removed. */
  number: number | null
  text: string
  /** The file of the picture a look draws, where it can. */
  picture: string | null
  /** The button that opens the picture, page or link. Its `note` is what the last press did, or why it could not. */
  open: { label: string; press: RowPress; isOut: boolean; note: string | null } | null
  /** Why the picture the agent gave is not shown. */
  noPicture: string | null
  /** The person's answer, sent or not. An OK the agent's change took back leaves none. */
  mark: 'ok' | 'comment' | null
  isSent: boolean
  comment: string | null
  /** The words in the point's comment field, while it is the open one. */
  field: string | null
  /** The comment field's placeholder. */
  hint: string
  /** What the agent changed since the answer, with the text and preview it was given to, where they differ. */
  change: { label: string; before: { text: string | null; preview: string | null } } | null
  buttons: { label: string; isOn: boolean; event: PointsEvent }[]
}

/** A button that sends. Its press is null while there is nothing to send, or too much. */
export type PointsSend = { label: string; press: RowPress | null }

export type PointsPage = {
  id: string
  title: string
  points: PointView[]
  /** The first point without an answer, where the page opens. Null when the page opens at its top. */
  startsAt: string | null
  send: PointsSend
  /** Null once every point has an answer. */
  allGood: PointsSend | null
  okRest: { label: string; event: PointsEvent } | null
  /** Why the last Send did not go, or why this one cannot. It stands beside Send. */
  note: string | null
}

/** What the answer was given to, where it differs from `now`. */
const beforeOf = (on: PointAnswer['on'], now: PointAnswer['on']) => ({
  text: on.text === now.text ? null : on.text,
  preview: on.preview === now.preview ? null : (on.preview ?? null),
})

type OpenField = { name: string; words: string } | null

const wordsIn = (field: OpenField, name: string) => (field && sameText(field.name, name) ? field.words : null)

/** The button that opens what shows a point of row `row` in `look`, or null when nothing does. */
function openButton(row: RowView, { name, preview }: PointState['point'], look: Look): PointView['open'] {
  if (!preview) return null
  const press: RowPress = { action: 'open-point', id: row.id, name }
  const f = row.feedback?.is === 'local' && row.feedback.result.action === actionId(press) ? row.feedback : null

  return {
    label: openPointLabel(preview, row.otherMachine),
    press,
    isOut: f?.result.state === 'pending',
    note: f && feedbackText(f, look, row.otherMachine?.name ?? null),
  }
}

function pointView(s: PointState, field: OpenField, row: RowView, look: Look): PointView {
  const { name, text, preview, noPicture } = s.point
  const { answer } = s
  const comment = answer?.comment ?? null
  const isOutdated = answer !== null && !s.isCurrent
  const open = wordsIn(field, name)

  return {
    name,
    number: s.number,
    text,
    picture: preview && isPicture(preview) ? preview : null,
    open: openButton(row, s.point, look),
    noPicture: noPicture ? `No picture: ${noPicture}` : null,
    mark: comment !== null ? 'comment' : isOk(s) ? 'ok' : null,
    isSent: answer !== null && !s.isNew,
    comment,
    field: open,
    hint: `Comment on point ${s.number}`,
    change: isOutdated
      ? {
          label: comment === null ? 'Changed after your OK' : 'Changed after your comment',
          before: beforeOf(answer.on, s.point),
        }
      : null,
    buttons: [
      { label: 'OK', isOn: isOk(s), event: { type: 'point-ok', name } },
      { label: 'Comment', isOn: open !== null, event: { type: 'point-field', name: open === null ? name : null } },
    ],
  }
}

function removedView(r: { name: string; comment: string; on: PointAnswer['on'] }, field: OpenField): PointView {
  const open = wordsIn(field, r.name)

  return {
    name: r.name,
    number: null,
    text: '',
    picture: null,
    open: null,
    noPicture: null,
    mark: 'comment',
    isSent: false,
    comment: r.comment,
    field: open,
    hint: 'Comment',
    change: { label: 'Removed by the agent', before: { text: r.on.text, preview: r.on.preview ?? null } },
    buttons: [
      {
        label: 'Comment',
        isOn: open !== null,
        event: { type: 'point-field', name: open === null ? r.name : null },
      },
    ],
  }
}

const tooLongText = (item: Item, answers: PointAnswers) =>
  replyTooLongError({ action: 'type', id: item.id, text: messages.points(item, answers) })

function sendOf(item: Item, label: string, answers: PointAnswers): PointsSend {
  const canSend = newAnswerCount(item.points ?? [], answers) > 0 && tooLongText(item, answers) === null

  return { label, press: canSend ? { action: 'answer-points', id: item.id, answers: { ...answers } } : null }
}

/** "Send" when every point is then answered, else how many answers go, as in "Send 3 of 7". */
function sendLabel(states: PointState[]): string {
  const sending = states.filter(s => s.isNew && s.isAnswered).length
  const isRestOpen = states.some(s => !s.isAnswered)

  return isRestOpen && sending > 0 ? `Send ${sending} of ${states.length}` : 'Send'
}

/** `ALL_GOOD_LABEL`, which names the points with a comment, as in "All good but 3 and 5". */
function allGoodLabel(states: PointState[]): string {
  const commented = states.filter(s => s.answer !== null && !isOk(s)).map(s => s.number)
  if (commented.length === 0) return ALL_GOOD_LABEL

  return `${ALL_GOOD_LABEL} but ${commented.length <= 2 ? commented.join(' and ') : `${commented.length} points`}`
}

/** Why the last Send on row `row` did not go, or null when none failed. */
function failedSendText(ui: UiState, row: RowView, look: Look): string | null {
  if (ui.errors[row.id]) return ui.errors[row.id]?.text ?? null
  if (ui.notes[row.id]) return noteText()

  return row.feedback?.is === 'notSent' ? feedbackText(row.feedback, look) : null
}

/** The words in the open field: the comment not sent, else the one sent before. */
function openField(ui: UiState, views: { name: string; comment: string | null }[], unsent: PointAnswers): OpenField {
  const name = ui.pointsPage?.field?.name
  if (name === undefined) return null
  const typed = Object.entries(unsent).find(([n]) => sameText(n, name))?.[1].comment

  return { name, words: typed ?? views.find(v => sameText(v.name, name))?.comment ?? '' }
}

/** The page of the question whose points are open in `look`, or null while none are. */
export function pointsPage(ui: UiState, view: SessionView, look: Look): PointsPage | null {
  const row = allRows(view).find(r => r.id === ui.pointsPage?.id)
  const item = row ? itemAsSent(view, row.id) : null
  if (!row || !item?.points) return null
  const { points } = item
  const unsent = unsentPointAnswers(view, item.id, ui.drafts[item.id])
  const answers = givenAnswers(unsent)
  const states = pointStates(points, answers)
  const field = openField(
    ui,
    states.map(s => ({ name: s.point.name, comment: s.answer?.comment ?? null })),
    unsent,
  )
  const removed = removedComments(points, unsent).filter(
    r => r.comment.trim() !== '' || wordsIn(field, r.name) !== null,
  )
  const hasRest = states.some(s => s.answer === null)
  const isAllAnsweredByRest = hasRest && states.every(s => s.answer === null || s.isAnswered)
  const firstOpen = states.find(s => !s.isAnswered)

  return {
    id: item.id,
    title: row.title,
    points: [...states.map(s => pointView(s, field, row, look)), ...removed.map(r => removedView(r, field))],
    startsAt: firstOpen && firstOpen !== states[0] ? firstOpen.point.name : null,
    send: sendOf(item, sendLabel(states), answers),
    allGood: isAllAnsweredByRest ? sendOf(item, allGoodLabel(states), givenAnswers(withRestOk(points, unsent))) : null,
    okRest: hasRest ? { label: 'OK the rest', event: { type: 'ok-rest' } } : null,
    note: tooLongText(item, answers) ?? failedSendText(ui, row, look),
  }
}

/** The button that opens the page of row `row`'s points, and how many are answered. Null on a row that has none. */
export function pointsButton(
  ui: Pick<UiState, 'drafts'>,
  view: SessionView,
  row: Pick<RowView, 'id' | 'state'>,
): { label: string; count: string | null; hotkey: string; event: PointsEvent } | null {
  const points = itemAsSent(view, row.id)?.points
  if (!points || row.state.is === 'settled') return null
  const answers = givenAnswers(unsentPointAnswers(view, row.id, ui.drafts[row.id]))
  const hasAnswer = pointStates(points, answers).some(s => s.isAnswered)

  return {
    label: ANSWER_POINTS.label,
    count: hasAnswer ? answeredText(points, answers) : null,
    hotkey: ANSWER_POINTS.hotkey,
    event: { type: 'open-points', id: row.id },
  }
}
