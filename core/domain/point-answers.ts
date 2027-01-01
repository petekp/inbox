// The answers a person gives to a question's points: which count, what a press sends, and what its host saves.

import type { DraftPointAnswer, Item, Ledger, Point, PointAnswer, PointSpot, SentPointAnswer } from '../../types'
import { sameText } from './ask-words'
import { isPicture } from './point-pictures'

export type PointAnswers = Readonly<Record<string, PointAnswer>>
type DraftPointAnswers = Readonly<Record<string, DraftPointAnswer>>

const isSameOn = (a: PointAnswer['on'], b: PointAnswer['on']) => a.text === b.text && a.preview === b.preview

/** Whether `answer` was given to `point` as it is now, with the same text and preview. */
export const isAnswerCurrent = (point: Point, answer: PointAnswer): boolean => isSameOn(answer.on, point)

/** The point as an answer given to it now quotes it. */
export const pointAsSeen = ({ text, preview }: Point): PointAnswer['on'] => ({ text, ...(preview ? { preview } : {}) })

/** What a comment, or the open field, is about. */
type About = Pick<PointAnswer, 'on' | 'spot'>

/** Where the page shows the place that `about` has on `point`, or null when its picture is not known. */
export function shownSpot(point: Point, { on, spot }: About): PointSpot | null {
  if (!spot || isSameOn(on, point)) return spot ?? null
  const picture = spot.picture ?? (spot.isOnBefore ? undefined : on.preview)

  return picture ? { ...spot, isOnBefore: true, picture } : null
}

/**
 * What Before shows of `point`, or null when it has no earlier form. The picture under the place that the open comment
 * `field`, or else the latest answer, is about comes first. Then comes what either was given to, if the agent changed
 * the point since, and then the agent's own earlier picture.
 */
export function beforeOf(point: Point, answers: PointAnswers, field: About | null): PointAnswer['on'] | null {
  const answer = pointStates([point], answers)[0]?.answer ?? null
  const about = field ?? answer
  const outdated = [field, answer].find(a => a && !isSameOn(a.on, point))?.on ?? null
  const pinned = about && shownSpot(point, about)
  if (pinned?.isOnBefore && pinned.picture) {
    const { picture } = pinned
    const seen = [outdated, point.answer?.on].find(on => on?.preview === picture)

    return { text: seen?.text ?? point.text, preview: picture }
  }
  const { text, beforePreview } = point

  return outdated ?? (beforePreview && isPicture(beforePreview) ? { text, preview: beforePreview } : null)
}

/** The place `spot` of `point`, as the person picked it on the page, with the file of the picture there. */
export function pinnedAt(point: Point, before: PointAnswer['on'] | null, { x, y, isOnBefore }: PointSpot): PointSpot {
  const picture = isOnBefore ? before?.preview : point.preview

  return { x, y, ...(isOnBefore ? { isOnBefore } : {}), ...(picture ? { picture } : {}) }
}

/** The files of the pictures that `answer` is about: the one its point had, and the one under its place. */
export const picturesUnder = ({ on, spot }: About): (string | undefined)[] => [on.preview, spot?.picture]

/** Where `spot` is, for the agent, such as "78% from the left and 70% from the top of its picture". */
export function spotWords({ x, y, isOnBefore }: PointSpot): string {
  const percent = (share: number) => `${Math.round(share * 100)}%`

  return `${percent(x)} from the left and ${percent(y)} from the top of its ${isOnBefore ? 'earlier ' : ''}picture`
}

const isSameSpot = (a: PointSpot | undefined, b: PointSpot | undefined) =>
  a?.x === b?.x && a?.y === b?.y && a?.isOnBefore === b?.isOnBefore && a?.picture === b?.picture

export const isSameAnswer = (a: PointAnswer, b: PointAnswer): boolean =>
  a.comment === b.comment && isSameOn(a.on, b.on) && isSameSpot(a.spot, b.spot)

/** The parts of an answer that a press sends. */
const asGiven = ({ comment, on, spot }: PointAnswer): PointAnswer => ({ comment, on, ...(spot ? { spot } : {}) })

const isBlank = ({ comment }: PointAnswer): boolean => comment?.trim() === ''

/** Each OK in `answers`, and each comment that has words, as a press sends them. A blank one leaves the OK it replaced. */
export function givenAnswers(answers: DraftPointAnswers | undefined): Record<string, PointAnswer> {
  return Object.fromEntries(
    Object.entries(answers ?? {}).flatMap(([name, answer]) => {
      const given = isBlank(answer) ? answer.replaced : answer

      return given ? [[name, asGiven({ ...given, comment: given.comment?.trim() ?? null })] as const] : []
    }),
  )
}

/** `answers` once no comment is being typed: a blank one gives way to the OK it replaced, and one with words to none. */
export const withoutBlanks = (answers: DraftPointAnswers): Record<string, DraftPointAnswer> =>
  Object.fromEntries(
    Object.entries(answers).flatMap(([name, answer]) => {
      const { replaced, ...own } = answer
      if (isBlank(answer)) return replaced ? [[name, replaced] as const] : []
      const isOverOk = answer.comment !== null && replaced !== undefined

      return [[name, isOverOk ? own : answer] as const]
    }),
  )

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isShare = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1

const isPointSpot = (s: unknown): s is PointSpot =>
  isRecord(s) &&
  isShare(s.x) &&
  isShare(s.y) &&
  (s.isOnBefore === undefined || s.isOnBefore === true) &&
  (s.picture === undefined || typeof s.picture === 'string')

const isPointAnswer = (a: unknown): a is PointAnswer =>
  isRecord(a) &&
  (a.comment === null || typeof a.comment === 'string') &&
  isRecord(a.on) &&
  typeof a.on.text === 'string' &&
  (a.on.preview === undefined || typeof a.on.preview === 'string') &&
  (a.spot === undefined || isPointSpot(a.spot))

const isDraftAnswer = (a: unknown): a is DraftPointAnswer =>
  isPointAnswer(a) && (!('replaced' in a) || a.replaced === undefined || isPointAnswer(a.replaced))

/** Whether `answers`, as read from JSON, are answers by point name. */
export const arePointAnswers = (answers: unknown): answers is Record<string, DraftPointAnswer> =>
  isRecord(answers) && Object.values(answers).every(isDraftAnswer)

const spotInOrder = (spot: PointSpot | undefined) =>
  spot ? [spot.x, spot.y, spot.isOnBefore ?? null, spot.picture ?? null] : null

const inOrder = (answers: PointAnswers) =>
  JSON.stringify(
    Object.entries(answers)
      .map(([name, { comment, on, spot }]) => [name, comment, on.text, on.preview ?? null, spotInOrder(spot)] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )

/** Whether two sets hold the same answers, in any order. */
export const isSameAnswers = (a: PointAnswers, b: PointAnswers): boolean => inOrder(a) === inOrder(b)

/** `answers` with an OK for each of `points` that has no answer at all, as All good gives. */
export function withRestOk(points: readonly Point[], answers: DraftPointAnswers): Record<string, DraftPointAnswer> {
  const rest = pointStates(points, givenAnswers(answers)).filter(s => s.answer === null)

  return {
    ...answers,
    ...Object.fromEntries(rest.map(s => [s.point.name, { comment: null, on: pointAsSeen(s.point) }])),
  }
}

/** The name `answers` has for the point called `name`. */
export const answerKey = (answers: PointAnswers, name: string): string | undefined =>
  Object.keys(answers).find(key => sameText(key, name))

export type PointState = {
  point: Point
  number: number
  /** The person's latest answer that counts, sent or not. An OK they have not sent gives way once its point changed. */
  answer: PointAnswer | null
  /** Whether that answer is one of `answers` and not sent before. */
  isNew: boolean
  /** Whether it was given to the point as it is now. */
  isCurrent: boolean
  isAnswered: boolean
}

/** Each of `points` with its answer: from `answers`, by point name, else the one sent before. */
export function pointStates(points: readonly Point[], answers: PointAnswers): PointState[] {
  return points.map((point, i) => {
    const key = answerKey(answers, point.name)
    const given = key === undefined ? undefined : answers[key]
    const sent = point.answer
    const isRepeat = given && sent && isSameAnswer(given, sent)
    const isOutdatedOk = given?.comment === null && !isAnswerCurrent(point, given)
    const isSentCurrent = sent !== undefined && isAnswerCurrent(point, sent)
    const isGivenLatest = given !== undefined && !isRepeat && !(isOutdatedOk && isSentCurrent)
    const answer = (isGivenLatest ? given : sent) ?? null
    const isCurrent = answer !== null && isAnswerCurrent(point, answer)

    return {
      point,
      number: i + 1,
      answer,
      isNew: isGivenLatest,
      isCurrent,
      isAnswered: isCurrent || (isGivenLatest && given.comment !== null),
    }
  })
}

export const isOk = (s: PointState): boolean => s.isCurrent && s.answer?.comment === null

/** The comments in `answers` on points the agent has since removed or renamed. */
export function removedComments(
  points: readonly Point[],
  answers: PointAnswers,
): { name: string; comment: string; on: PointAnswer['on'] }[] {
  return Object.entries(answers).flatMap(([name, { comment, on }]) =>
    comment === null || points.some(p => sameText(p.name, name)) ? [] : [{ name, comment, on }],
  )
}

/** Whether every point is OK once `answers` is sent, with nothing else to say, so the question is settled. */
export const isAllOk = (points: readonly Point[], answers: PointAnswers): boolean =>
  pointStates(points, answers).every(isOk) && removedComments(points, answers).length === 0

/** How many answers a press of `answers` sends. An OK given to other words does not count. */
export function newAnswerCount(points: readonly Point[], answers: PointAnswers): number {
  const isSent = (s: PointState) => s.isNew && s.isAnswered

  return pointStates(points, answers).filter(isSent).length + removedComments(points, answers).length
}

export const ALL_GOOD_LABEL = 'All good'

/** "3 of 7 answered", counting the answers sent before and those in `answers`. */
export function answeredText(points: readonly Point[], answers: PointAnswers): string {
  return `${pointStates(points, answers).filter(s => s.isAnswered).length} of ${points.length} answered`
}

/** What a row reads for a press of `answers`, as in "Sending: 3 of 7 answered". */
export const answersLabel = (points: readonly Point[], answers: PointAnswers): string =>
  isAllOk(points, answers) ? ALL_GOOD_LABEL : answeredText(points, answers)

/** `answer` as one sent in its place keeps it. What it took the place of stays only while its own message is open. */
function keptBefore(answer: SentPointAnswer, open: ReadonlySet<number>): SentPointAnswer {
  const { before, ...rest } = answer

  return before && open.has(answer.at) ? { ...rest, before: keptBefore(before, open) } : rest
}

/**
 * `points` with `answers`, which a press at `at` sends, saved on them. `asked` are the same points with only the answers
 * that count as sent, and `open` when each send went whose message has not arrived.
 */
export function withAnswersSent(
  points: readonly Point[],
  asked: readonly Point[],
  answers: PointAnswers,
  at: number,
  open: ReadonlySet<number>,
): Point[] {
  const states = pointStates(asked, answers)

  return points.map((point, i): Point => {
    const state = states[i]
    if (!state?.isNew || state.answer === null) return point
    const before = point.answer ? { before: keptBefore(point.answer, open) } : {}

    return { ...point, answer: { ...asGiven(state.answer), at, ...before } }
  })
}

function withoutSendsIn(answer: SentPointAnswer | undefined, ats: ReadonlySet<number>): SentPointAnswer | undefined {
  if (answer === undefined || ats.has(answer.at)) return answer && withoutSendsIn(answer.before, ats)
  const { before, ...rest } = answer
  const left = withoutSendsIn(before, ats)

  return left ? { ...rest, before: left } : rest
}

/** `points` without the answers that the presses at `ats` sent: each point has the one before it again. */
export function withoutSends(points: readonly Point[], ats: ReadonlySet<number>): Point[] {
  return points.map((p): Point => {
    const { answer, ...point } = p
    const left = withoutSendsIn(answer, ats)

    return left ? { ...point, answer: left } : point
  })
}

/** Whether the press at `at` sent `answer`, or one that it took the place of. */
export const isSentAt = (answer: SentPointAnswer | undefined, at: number): boolean =>
  answer !== undefined && (answer.at === at || isSentAt(answer.before, at))

/**
 * `ledger` without the answers the press at `at` sent on question `id`, whose message did not go. A closed question
 * loses them too, so it does not have them as sent once it opens again.
 */
export function withAnswersTakenBack(ledger: Ledger, id: string, at: number): Ledger {
  const isAsked = (i: Item | undefined): i is Item & { points: Point[] } =>
    i?.id === id && i.points?.some(p => isSentAt(p.answer, at)) === true
  if (!ledger.items.some(isAsked) && !ledger.closed.some(c => isAsked(c.item))) return ledger
  const takenBack = (i: Item): Item => (isAsked(i) ? { ...i, points: withoutSends(i.points, new Set([at])) } : i)
  const closed = ledger.closed.map(c => (c.item ? { ...c, item: takenBack(c.item) } : c))

  return { ...ledger, items: ledger.items.map(takenBack), closed }
}

/** Whether a point of `item` has no answer sent that counts, so the question is not settled. */
export const hasUnansweredPoint = (item: Pick<Item, 'points'>): boolean =>
  pointStates(item.points ?? [], {}).some(s => !s.isAnswered)
