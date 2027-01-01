import type { Draft, DraftPointAnswer, Item, Point, PointAnswer, PointSpot, PointsPageUi } from '../../types'
import { sameText } from '../domain/ask-words'
import {
  answerKey,
  beforeOf,
  givenAnswers,
  isAnswerCurrent,
  isSameAnswer,
  pinnedAt,
  pointAsSeen,
  pointStates,
  shownSpot,
  withoutBlanks,
} from '../domain/point-answers'
import type { LatestAnswers } from '../domain/point-sends'
import { orNoDraft, withDraft } from './draft-parts'
import { pointsPageAt } from './points-open'
import type { SessionView } from './session-view'
import { withDraftEdited } from './ui-controller-reply'
import { withCursorKeptOn } from './ui-controller-selection'
import { releasedDrafts, sentFate, withWaitingReplyOut } from './ui-controller-sent-drafts'
import { itemAsSent, latestIn, unsentPointAnswers } from './ui-controller-sent-reply'
import { withCommands } from './ui-controller-types'
import type { PointsEvent, UiState, UiStep } from './ui-controller-types'

type DraftAnswers = Record<string, DraftPointAnswer>

const without = (answers: DraftAnswers, key: string): DraftAnswers => {
  const { [key]: _gone, ...others } = answers

  return others
}

const answerNamed = (answers: DraftAnswers, name: string): DraftPointAnswer | undefined => {
  const key = answerKey(answers, name)

  return key === undefined ? undefined : answers[key]
}

/**
 * `draft` once the person changed its unsent answers from `before` to `after`. It leaves out each lost answer they left
 * as it was, which the page reads from `latest`, and notes each sent one they changed or took back.
 */
function withAnswers(draft: Draft, before: DraftAnswers, after: DraftAnswers, latest: LatestAnswers): Draft {
  const own = { ...after }
  const tookBack = { ...draft.tookBack }
  for (const [name, { at, answer }] of Object.entries(latest)) {
    const now = answerNamed(after, name)
    const was = answerNamed(before, name)
    if (now === answer) delete own[name]
    else if (was && isSameAnswer(was, answer) && !(now && isSameAnswer(now, answer))) tookBack[name] = at
  }

  return { ...draft, points: own, ...(Object.keys(tookBack).length > 0 ? { tookBack } : {}) }
}

/** Opens the page of question `id`'s points, with the answers the person has not sent. An open field closes. */
function openPoints(ui: UiState, view: SessionView, id: string, now: number): UiStep {
  if (!itemAsSent(view, id)?.points) return withCommands(ui)
  const { draft, sentReplies } = withWaitingReplyOut(ui, view, id, 'points')
  const drafts = { ...ui.drafts, [id]: { text: '', since: now, ...draft } }
  const pointsPage = pointsPageAt({ drafts }, view, id)
  const next: UiState = { ...ui, typing: null, pointsPage, drafts, sentReplies, repliedOn: null }

  return withCommands(withCursorKeptOn(next, ui, view, id))
}

/** `answers` once the person pressed OK on `point`: given, or taken back when it was. */
function okPressed(answers: DraftAnswers, point: Point): DraftAnswers {
  const key = answerKey(answers, point.name) ?? point.name
  const given = givenAnswers(answers)[key]
  const isOkNow = given?.comment === null && isAnswerCurrent(point, given)
  const before = answers[key]?.replaced
  const replaced = before && before.comment !== null ? before : undefined
  if (isOkNow && replaced) return { ...answers, [key]: replaced }
  const isSentOk = point.answer?.comment === null && isAnswerCurrent(point, point.answer)
  if (isOkNow || (isSentOk && !given)) return without(answers, key)
  const comment = given && given.comment !== null ? given : replaced

  return { ...answers, [key]: { comment: null, on: pointAsSeen(point), ...(comment ? { replaced: comment } : {}) } }
}

type Field = NonNullable<PointsPageUi['field']>

/** The comment `text` typed in `field`, in the place of `was`. It keeps an OK, which comes back if the field closes blank. */
function typedOver(was: DraftPointAnswer | undefined, text: string, { on, spot }: Field): DraftPointAnswer {
  const ok = was?.comment === null ? was : was?.replaced

  return {
    ...{ comment: text, on, ...(spot ? { spot } : {}) },
    ...(ok ? { replaced: { comment: ok.comment, on: ok.on } } : {}),
  }
}

/** `page` with the comment on `point` about the place `spot` of its picture: the one being typed, and the one given. */
function movedTo(page: Answering, point: Point, spot: PointSpot): Answering {
  const { answers, field } = page
  const key = answerKey(answers, point.name) ?? point.name
  const given = answers[key] ?? point.answer
  const isTyped = field !== null && sameText(field.name, point.name)
  const comment = given?.comment ?? null
  const before = beforeOf(point, givenAnswers(answers), isTyped ? field : null)
  const pinned = { on: pointAsSeen(point), spot: pinnedAt(point, before, spot) }

  return {
    ...page,
    field: isTyped ? { ...field, ...pinned } : field,
    answers: comment === null ? answers : { ...answers, [key]: { ...answers[key], comment, ...pinned } },
  }
}

/** The place that the comment `had` on `point` leaves to the words typed over it, while the page shows the picture it is on. */
function spotKept(point: Point | undefined, had: PointAnswer, isBefore: boolean): PointSpot | undefined {
  const isInView = !point || isAnswerCurrent(point, had) || isBefore
  if (!isInView) return undefined

  return point ? (shownSpot(point, had) ?? undefined) : had.spot
}

type Shown = Omit<PointsPageUi, 'id'>
type Answering = Shown & { answers: DraftAnswers }

/** `page` on the point called `name`, as it is now. An open field closes, and keeps its words. */
const showing = ({ answers }: Answering, name: string | null): Answering => ({
  at: name,
  isBefore: false,
  field: null,
  answers: withoutBlanks(answers),
})

/** `page` once the person answered the point called `name`: on the next one without an answer, or where it is. */
function answered(page: Answering, points: readonly Point[], name: string): Answering {
  const states = pointStates(points, givenAnswers(page.answers))
  const here = states.findIndex(s => sameText(s.point.name, name))
  const isAnswered = states[here]?.isAnswered === true
  const next = isAnswered ? [...states.slice(here + 1), ...states.slice(0, here)].find(s => !s.isAnswered) : undefined

  return showing(page, next?.point.name ?? name)
}

/** What each event on the open page of `item`'s points does to what it shows and to the answers not sent. */
function pointsAfter(
  page: Answering,
  item: Item,
  e: Exclude<PointsEvent, { type: 'open-points' | 'leave-points' }>,
): Answering {
  const points = item.points ?? []
  const pointCalled = (name: string) => points.find(p => sameText(p.name, name))
  switch (e.type) {
    case 'point-show':
      return showing(page, e.name)
    case 'point-flip':
      return { ...page, isBefore: e.isBefore }
    case 'point-ok': {
      const point = pointCalled(e.name)

      return point ? answered({ ...page, answers: okPressed(page.answers, point) }, points, point.name) : page
    }
    case 'point-field': {
      if (e.name === null) return { ...page, field: null, answers: withoutBlanks(page.answers) }
      const shown = showing(page, e.name)
      const point = pointCalled(e.name)
      const key = answerKey(shown.answers, e.name)
      const given = key === undefined ? undefined : shown.answers[key]
      const had = given ?? point?.answer
      const on = point ? pointAsSeen(point) : had?.on
      const spot = had && spotKept(point, had, page.isBefore)
      const field = on ? { name: point?.name ?? e.name, on, ...(spot ? { spot } : {}) } : null
      const opened = { ...shown, isBefore: page.isBefore, field }

      return point && e.spot ? movedTo(opened, point, e.spot) : opened
    }
    case 'point-spot': {
      const point = pointCalled(e.name)

      return point ? movedTo(page, point, e.spot) : page
    }
    case 'point-comment': {
      const { field } = page
      if (!field) return page
      const key = answerKey(page.answers, field.name) ?? field.name

      return { ...page, answers: { ...page.answers, [key]: typedOver(page.answers[key], e.text, field) } }
    }
    case 'point-comment-done':
      return page.field ? answered(page, points, page.field.name) : page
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
    const drafts = withDraft(ui.drafts, open.id, orNoDraft(left))

    return withCommands(releasedDrafts({ ...ui, pointsPage: null, drafts }, view, now))
  }
  const item = itemAsSent(view, open.id)
  if (!item) return withCommands(ui)
  const unsent = unsentPointAnswers(view, open.id, draft)
  const { answers, ...shown } = pointsAfter({ ...open, answers: unsent }, item, e)
  const next = withDraftEdited(ui, open.id, withAnswers(draft, unsent, answers, latestIn(view, open.id)))

  return withCommands({ ...next, pointsPage: { ...shown, id: open.id } })
}

/** The comments in `answers`, as the words of a reply. */
const commentsAsText = (answers: Draft['points']): string[] =>
  Object.entries(givenAnswers(answers)).flatMap(([name, { comment }]) =>
    comment === null ? [] : [`${name}: ${comment}`],
  )

/**
 * The comments on question `id` that did not reach the agent, as the first words of its reply field, once the agent
 * asked it again without points. A reply that carries one since takes its place.
 */
export function lostCommentsSeed(ui: UiState, view: SessionView, id: string): string | undefined {
  const item = itemAsSent(view, id)
  if (!item || item.points) return undefined
  const lost = commentsAsText(unsentPointAnswers(view, id, ui.drafts[id]))

  return lost.length > 0 ? lost.join('\n') : undefined
}

/** `draft` for a question that has no points anymore: its comments become the words of a reply. */
function draftWithoutPoints(draft: Draft): Draft {
  const { points: _points, ...rest } = draft

  return {
    ...rest,
    text: [draft.text, ...commentsAsText(draft.points)].filter(words => words.trim() !== '').join('\n'),
  }
}

/**
 * `draft` without the answers `points` already have as sent, as from another app, and those that arrived for a point
 * the agent has since removed. Undefined when nothing is left.
 */
function draftWithoutSent(draft: Draft, points: readonly Point[], latest: LatestAnswers): Draft | undefined {
  const isSent = ([name, answer]: [string, DraftPointAnswer]) => {
    const point = points.find(p => sameText(p.name, name))
    if (!point) return wentAs(latest, 'arrived', name, answer)

    return point.answer !== undefined && isSameAnswer(point.answer, answer)
  }

  return orNoDraft({
    ...draft,
    points: Object.fromEntries(Object.entries(draft.points ?? {}).filter(e => !isSent(e))),
  })
}

/** The `latest` answer sent to the point called `name`. */
const latestTo = (latest: LatestAnswers, name: string): LatestAnswers[string] | undefined =>
  Object.entries(latest).find(([n]) => sameText(n, name))?.[1]

/** Whether `answer` is the `latest` one sent to the point called `name`, and `went` so. */
function wentAs(latest: LatestAnswers, went: LatestAnswers[string]['went'], name: string, answer: DraftPointAnswer) {
  const sent = latestTo(latest, name)

  return sent !== undefined && sent.went === went && isSameAnswer(sent.answer, answer)
}

/** `draft` with only the notes of answers taken back that are still the `latest` sent, or undefined when nothing is left. */
function withCurrentNotes(draft: Draft, latest: LatestAnswers): Draft | undefined {
  const { tookBack = {}, ...rest } = draft
  const kept = Object.entries(tookBack).filter(([name, at]) => latestTo(latest, name)?.at === at)

  return orNoDraft(kept.length > 0 ? { ...rest, tookBack: Object.fromEntries(kept) } : rest)
}

/**
 * `ui` after a read. A points page whose question left closes. Each other draft is as `draftWithoutSent` or
 * `draftWithoutPoints` gives it, once no reply that carries it is on its way.
 */
export function readPoints(ui: UiState, view: SessionView, now: number): UiState {
  const open = ui.pointsPage
  const isGone = open !== undefined && open !== null && !itemAsSent(view, open.id)?.points
  let next = isGone ? { ...ui, pointsPage: null } : ui
  for (const [id, saved] of Object.entries(ui.drafts)) {
    if (next.pointsPage?.id === id || next.typing === id) continue
    const latest = latestIn(view, id)
    const draft = saved.tookBack ? withCurrentNotes(saved, latest) : saved
    if (draft !== saved) next = { ...next, drafts: withDraft(next.drafts, id, draft) }
    const item = draft?.points ? itemAsSent(view, id) : null
    if (!draft || !item) continue
    if (item.points) {
      if (!ui.sentReplies[id]?.points)
        next = { ...next, drafts: withDraft(next.drafts, id, draftWithoutSent(draft, item.points, latest)) }
      continue
    }
    const isPending = Object.entries(draft.points ?? {}).some(([name, a]) => wentAs(latest, 'pending', name, a))
    if (sentFate(next, view, id, now) === 'wait' || isPending) continue
    const unsent = Object.entries(unsentPointAnswers(view, id, draft))
    const left = unsent.filter(([name, a]) => !wentAs(latest, 'arrived', name, a))
    next = withDraftEdited(next, id, draftWithoutPoints({ ...draft, points: Object.fromEntries(left) }))
  }

  return next
}
