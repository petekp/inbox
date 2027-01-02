import type { Item, PointAnswer, PointSpot } from '../../types'
import {
  ALL_GOOD_LABEL,
  answeredText,
  beforeOf,
  givenAnswers,
  isOk,
  newAnswerCount,
  pointStates,
  removedComments,
  shownSpot,
  withRestOk,
} from '../domain/point-answers'
import type { PointAnswers, PointState } from '../domain/point-answers'
import { sameText } from '../domain/ask-words'
import { messages } from '../domain/press-messages'
import { openPointLabel } from '../domain/point-opens'
import { isPicture, noPictureText } from '../domain/point-pictures'
import { actionId } from '../domain/press-labels'
import type { RowPress } from '../domain/presses'
import { ANSWER_POINTS } from './action-plan'
import { feedbackText, feedbackTone, notSentOf, statusPlaces } from './feedback'
import type { Feedback, FeedbackTone } from './feedback'
import { MAX_MCP_REPLY_CHARS } from './mcp-tab'
import { noteText } from './press-reducer'
import { allRows } from './rows'
import type { Look, RowView } from './rows'
import type { SessionView } from './session-view'
import { withoutArrivedInField } from './ui-controller-sent-drafts'
import { itemAsSent, unsentPointAnswers } from './ui-controller-sent-reply'
import type { PointsEvent, UiState } from './ui-controller-types'

export type PointView = {
  name: string
  /** Null on a comment whose point the agent removed, which shows the point as it was. */
  number: number | null
  text: string
  /** The file of the picture a look draws, where it can. */
  picture: string | null
  /** The point as it was, which the person flips to, as `beforeOf` gives it. */
  before: { text: string; picture: string | null } | null
  /** The button that opens the page, file or link behind the point. Its `note` is what the last press did, or why not. */
  open: { label: string; press: RowPress; isOut: boolean; note: { text: string; tone: FeedbackTone } | null } | null
  /** Why the picture the agent gave is not shown. */
  noPicture: string | null
  /** The person's answer, sent or not, or that the agent changed the point since, so it needs another. */
  mark: 'ok' | 'comment' | 'changed' | null
  isSent: boolean
  comment: string | null
  /** The place on its picture that the comment, or the open field, is about. */
  spot: PointSpot | null
  /** The words in the point's comment field, while it is the open one. */
  field: string | null
  /** The comment field's placeholder. */
  hint: string
  /** What the agent did to the point since the person's answer. */
  change: string | null
  buttons: { label: string; isOn: boolean; event: PointsEvent }[]
}

/** A button that sends. Its press is null while there is nothing to send, or too much. */
export type PointsSend = { label: string; press: RowPress | null }

export type PointsPage = {
  id: string
  title: string
  points: PointView[]
  /** The index of the point the page shows. */
  at: number
  /** Whether it shows that point as it was. */
  isBefore: boolean
  send: PointsSend
  /** Null once every point has an answer. */
  allGood: PointsSend | null
  /** Why the last Send did not go, or why this one cannot. It stands beside Send. */
  note: string | null
}

const pictureIn = (preview: string | undefined) => (preview && isPicture(preview) ? preview : null)

const asWas = (on: PointAnswer['on']) => ({ text: on.text, picture: pictureIn(on.preview) })

type OpenField = (Pick<PointAnswer, 'on' | 'spot'> & { name: string; words: string }) | null

const fieldOf = (field: OpenField, name: string) => (field && sameText(field.name, name) ? field : null)
const wordsIn = (field: OpenField, name: string) => fieldOf(field, name)?.words ?? null

/** What a press that opens point `name` did. The page shows the name over it, so the line leaves it out. */
export function pointOpenedLine(f: Feedback, name: string, look: Look, there: string | null) {
  const text = feedbackText(f, look, there)
  const isFailed = f.is !== 'local' || f.result.state === 'failed'

  return { text: isFailed ? text : text.replace(` ${name}`, () => ''), tone: feedbackTone(f) }
}

/** The button that opens what is behind a point of row `row` in `look`, or null when the page shows it all. */
function openButton(row: RowView, { name, preview, opens }: PointState['point'], look: Look): PointView['open'] {
  const target = opens ?? (pictureIn(preview) === null ? preview : undefined)
  if (!target) return null
  const press: RowPress = { action: 'open-point', id: row.id, name }
  const { underActions } = statusPlaces(row.feedback, true)
  const f = underActions?.is === 'local' && underActions.result.action === actionId(press) ? underActions : null

  return {
    label: openPointLabel(target, row.otherMachine),
    press,
    isOut: f?.result.state === 'pending',
    note: f && pointOpenedLine(f, name, look, row.otherMachine?.name ?? null),
  }
}

function markOf(s: PointState, isOutdated: boolean): PointView['mark'] {
  if (!s.isAnswered) return isOutdated ? 'changed' : null

  return isOk(s) ? 'ok' : 'comment'
}

function pointView(
  s: PointState,
  field: OpenField,
  before: PointAnswer['on'] | null,
  row: RowView,
  look: Look,
): PointView {
  const { name, text, preview, noPicture } = s.point
  const { answer } = s
  const comment = answer?.comment ?? null
  const isOutdated = answer !== null && !s.isCurrent
  const open = wordsIn(field, name)
  const pinned = fieldOf(field, name) ?? answer

  return {
    name,
    number: s.number,
    text,
    picture: pictureIn(preview),
    before: before && asWas(before),
    open: openButton(row, s.point, look),
    noPicture: noPicture ? noPictureText(noPicture) : null,
    mark: markOf(s, isOutdated),
    isSent: answer !== null && !s.isNew,
    comment,
    spot: pinned && shownSpot(s.point, pinned),
    field: open,
    hint: `Comment on point ${s.number}`,
    change: isOutdated ? (comment === null ? 'Changed after your OK' : 'Changed after your comment') : null,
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
    ...asWas(r.on),
    before: null,
    open: null,
    noPicture: null,
    mark: 'comment',
    isSent: false,
    comment: r.comment,
    spot: null,
    field: open,
    hint: 'Comment',
    change: 'Removed by the agent',
    buttons: [
      {
        label: 'Comment',
        isOn: open !== null,
        event: { type: 'point-field', name: open === null ? r.name : null },
      },
    ],
  }
}

/** Why `answers` cannot go together, or null when their message is as short as a reply has to be. */
function tooLongText(item: Item, answers: PointAnswers): string | null {
  const { length } = messages.points(item, answers)
  const count = (n: number) => n.toLocaleString('en-US')

  return length > MAX_MCP_REPLY_CHARS
    ? `Your answers have ${count(length)} characters. One message holds ${count(MAX_MCP_REPLY_CHARS)}.`
    : null
}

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

  const unsent = notSentOf(row.feedback)

  return unsent && feedbackText(unsent, look)
}

/** The words in the open field: the comment not sent, else the one sent before. */
function openField(ui: UiState, views: { name: string; comment: string | null }[], unsent: PointAnswers): OpenField {
  const open = ui.pointsPage?.field
  if (!open) return null
  const { name } = open
  const typed = Object.entries(unsent).find(([n]) => sameText(n, name))?.[1].comment

  return { ...open, words: typed ?? views.find(v => sameText(v.name, name))?.comment ?? '' }
}

/** The page of the question whose points are open in `look`, or null while none are. */
export function pointsPage(ui: UiState, view: SessionView, look: Look): PointsPage | null {
  const row = allRows(view).find(r => r.id === ui.pointsPage?.id)
  const item = row ? itemAsSent(view, row.id) : null
  if (!row || !item?.points) return null
  const { points } = item
  const unsent = unsentPointAnswers(view, item.id, ui.drafts[item.id])
  const answers = givenAnswers(unsent)
  const sending = withoutArrivedInField(ui, item.id, unsent)
  const given = givenAnswers(sending)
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
  const before = (s: PointState) => beforeOf(s.point, answers, fieldOf(field, s.point.name))
  const views = [
    ...states.map(s => pointView(s, field, before(s), row, look)),
    ...removed.map(r => removedView(r, field)),
  ]
  const shownName = ui.pointsPage?.at ?? states.find(s => !s.isAnswered)?.point.name ?? ''
  const at = Math.max(
    0,
    views.findIndex(v => sameText(v.name, shownName)),
  )

  return {
    id: item.id,
    title: row.title,
    points: views,
    at,
    isBefore: ui.pointsPage?.isBefore === true && views[at]?.before !== null,
    send: sendOf(item, sendLabel(pointStates(points, given)), given),
    allGood: isAllAnsweredByRest ? sendOf(item, allGoodLabel(states), givenAnswers(withRestOk(points, sending))) : null,
    note: tooLongText(item, given) ?? failedSendText(ui, row, look),
  }
}

export const pointsLabel = ({ label, count }: { label: string; count: string | null }): string =>
  count === null ? label : `${label}: ${count}`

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
