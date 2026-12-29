import type { Draft, DraftPointAnswer, Item, LastAction, Point } from '../../types'
import { sameText } from '../domain/ask-words'
import {
  answerKey,
  givenAnswers,
  isAnswerCurrent,
  isSameAnswer,
  pointAsSeen,
  withRestOk,
} from '../domain/point-answers'
import { withDraft } from './draft-parts'
import type { SessionView } from './session-view'
import { hasWords } from './timing'
import { withDraftEdited } from './ui-controller-reply'
import { withCursorKeptOn } from './ui-controller-selection'
import { releasedDrafts, sentFate, withWaitingReplyOut } from './ui-controller-sent-drafts'
import { isStillSending, itemAsSent, unconfirmedIn } from './ui-controller-sent-reply'
import { withCommands } from './ui-controller-types'
import type { PointsEvent, UiState, UiStep } from './ui-controller-types'

type DraftAnswers = Record<string, DraftPointAnswer>

const without = (answers: DraftAnswers, key: string): DraftAnswers => {
  const { [key]: _gone, ...others } = answers

  return others
}

/** `answers` without the comments that hold no words. */
const withoutBlanks = (answers: DraftAnswers): DraftAnswers => {
  const given = givenAnswers(answers)

  return Object.fromEntries(Object.entries(answers).filter(([name]) => given[name] !== undefined))
}

/**
 * `draft` with each of the `unconfirmed` answers whose point it has no answer to. It takes the answers of one send in
 * once, so one the person takes back stays out.
 */
function withUnconfirmed(draft: Draft, unconfirmed: LastAction['priorAnswers'] | null): Draft {
  if (!unconfirmed || draft.tookAnswersOf === unconfirmed.at) return draft
  const own = draft.points ?? {}
  const missing = Object.entries(unconfirmed.points).filter(([name]) => answerKey(own, name) === undefined)

  return { ...draft, points: { ...own, ...Object.fromEntries(missing) }, tookAnswersOf: unconfirmed.at }
}

/** Opens the page of question `id`'s points, with the answers the person has not sent. An open field closes. */
function openPoints(ui: UiState, view: SessionView, id: string, now: number): UiStep {
  if (!itemAsSent(view, id)?.points) return withCommands(ui)
  const { draft, sentReplies } = withWaitingReplyOut(ui, view, id, 'points')
  const opened = withUnconfirmed({ text: '', since: now, ...draft }, unconfirmedIn(view, id))
  const drafts = { ...ui.drafts, [id]: opened }
  const next: UiState = { ...ui, typing: null, pointsPage: { id, field: null }, drafts, sentReplies, repliedOn: null }

  return withCommands(withCursorKeptOn(next, ui, view, id))
}

/** `answers` once the person pressed OK on `point`: given, or taken back when it was. */
function okPressed(answers: DraftAnswers, point: Point): DraftAnswers {
  const key = answerKey(answers, point.name) ?? point.name
  const given = givenAnswers(answers)[key]
  const isOkNow = given?.comment === null && isAnswerCurrent(point, given)
  const replaced = answers[key]?.replaced
  if (isOkNow && replaced) return { ...answers, [key]: replaced }
  const isSentOk = point.answer?.comment === null && isAnswerCurrent(point, point.answer)
  if (isOkNow || (isSentOk && !given)) return without(answers, key)
  const comment = given && given.comment !== null ? given : replaced

  return { ...answers, [key]: { comment: null, on: pointAsSeen(point), ...(comment ? { replaced: comment } : {}) } }
}

/** What each event on the open page of `item`'s points does to its field and to the answers not sent. */
function pointsAfter(
  page: { field: NonNullable<UiState['pointsPage']>['field']; answers: DraftAnswers },
  item: Item,
  e: Exclude<PointsEvent, { type: 'open-points' | 'leave-points' }>,
): typeof page {
  const points = item.points ?? []
  const pointCalled = (name: string) => points.find(p => sameText(p.name, name))
  switch (e.type) {
    case 'point-ok': {
      const point = pointCalled(e.name)
      if (!point) return page
      const field = page.field && sameText(page.field.name, e.name) ? null : page.field

      return { field, answers: okPressed(page.answers, point) }
    }
    case 'point-field': {
      const answers = withoutBlanks(page.answers)
      if (e.name === null) return { field: null, answers }
      const point = pointCalled(e.name)
      const key = answerKey(answers, e.name)
      const on = point ? pointAsSeen(point) : key === undefined ? undefined : answers[key]?.on

      return { field: on ? { name: point?.name ?? e.name, on } : null, answers }
    }
    case 'point-comment': {
      const { field } = page
      if (!field) return page
      const key = answerKey(page.answers, field.name) ?? field.name

      return { field, answers: { ...page.answers, [key]: { comment: e.text, on: field.on } } }
    }
    case 'ok-rest':
      return { field: null, answers: withRestOk(points, withoutBlanks(page.answers)) }
  }
}

/** What an event of the points page does. Each but `open-points` acts on the page that is open. */
export function pointsStep(ui: UiState, view: SessionView, e: PointsEvent, now: number): UiStep {
  if (e.type === 'open-points') return openPoints(ui, view, e.id, now)
  const open = ui.pointsPage
  if (!open) return withCommands(ui)
  const draft = ui.drafts[open.id] ?? { text: '', since: now }
  if (e.type === 'leave-points') {
    const left = { ...draft, points: withoutBlanks(draft.points ?? {}) }
    const drafts = withDraft(ui.drafts, open.id, hasWords(left) ? left : undefined)

    return withCommands(releasedDrafts({ ...ui, pointsPage: null, drafts }, view, now))
  }
  const item = itemAsSent(view, open.id)
  if (!item) return withCommands(ui)
  const { field, answers } = pointsAfter({ field: open.field, answers: draft.points ?? {} }, item, e)
  const next = withDraftEdited(ui, open.id, { ...draft, points: answers })

  return withCommands({ ...next, pointsPage: { id: open.id, field } })
}

/** The comments in `draft`, as the words of a reply, for a question that has no points anymore. */
function commentsAsText(draft: Draft): string {
  const comments = Object.entries(givenAnswers(draft.points)).flatMap(([name, { comment }]) =>
    comment === null ? [] : [`${name}: ${comment}`],
  )

  return [draft.text, ...comments].filter(words => words.trim() !== '').join('\n')
}

/** `draft` for a question that has no points anymore: its comments become the words of a reply. */
function draftWithoutPoints(draft: Draft): Draft {
  const { points: _points, tookAnswersOf: _took, ...rest } = draft

  return { ...rest, text: commentsAsText(draft) }
}

/** `draft` without the answers `points` already have as sent, as from another app, or undefined when nothing is left. */
function draftWithoutSent(draft: Draft, points: readonly Point[]): Draft | undefined {
  const isSent = ([name, answer]: [string, DraftPointAnswer]) => {
    const sent = points.find(p => sameText(p.name, name))?.answer

    return sent !== undefined && isSameAnswer(sent, answer)
  }
  const left = { ...draft, points: Object.fromEntries(Object.entries(draft.points ?? {}).filter(e => !isSent(e))) }

  return hasWords(left) ? left : undefined
}

/**
 * `ui` after a read. A points page whose question left closes, and an open one takes in answers that turned out
 * unconfirmed. Each other draft is as `draftWithoutSent` or `draftWithoutPoints` gives it, once no reply that carries
 * it is on its way.
 */
export function readPoints(ui: UiState, view: SessionView, now: number): UiState {
  const open = ui.pointsPage
  const isGone = open !== undefined && open !== null && !itemAsSent(view, open.id)?.points
  let next = isGone ? { ...ui, pointsPage: null } : ui
  for (const [id, draft] of Object.entries(ui.drafts)) {
    if (next.pointsPage?.id === id) {
      next = { ...next, drafts: { ...next.drafts, [id]: withUnconfirmed(draft, unconfirmedIn(view, id)) } }
      continue
    }
    const item = draft.points && next.typing !== id ? itemAsSent(view, id) : null
    if (!item) continue
    const isOnItsWay = sentFate(next, view, id, now) === 'wait' || isStillSending(view, id)
    if (!item.points && !isOnItsWay) next = withDraftEdited(next, id, draftWithoutPoints(draft))
    if (item.points && ui.sentReplies[id] === undefined)
      next = { ...next, drafts: withDraft(next.drafts, id, draftWithoutSent(draft, item.points)) }
  }

  return next
}
