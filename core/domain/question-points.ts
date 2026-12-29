// The points of a question that asks for one decision on several things, as a `record` call gives them.

import type { Item, Point } from '../../types'
import { sameText } from './ask-words'
import { MAX_POINTS, MIN_POINTS, POINT_LIMITS } from './field-limits'
import { previewsOf } from './option-previews'
import { copiedPreview } from './point-pictures'
import type { PointPictures } from './point-pictures'

type PointText = Pick<Point, 'name' | 'text'>

/** A number the agent wrote before a point's name, as "3. " or "(3) ", which every look shows itself. */
const WRITTEN_NUMBER = /^\(?\d{1,2}[.):]\s+/

/** A point written as text: its first line is its name, and the rest says what it is. */
function readPoint(written: string): PointText {
  const [first = '', ...rest] = written.split('\n')

  return { name: first.trim().replace(WRITTEN_NUMBER, ''), text: rest.join('\n').trim() }
}

function pointProblems(point: PointText, at: number): string[] {
  const { name, text } = POINT_LIMITS
  if (point.name === '') return [`item ${at + 1} of points has no text.`]

  return [
    ...(point.name.length > name
      ? [
          `the first line of item ${at + 1} of points has ${point.name.length} characters, more than the ${name} of a name.`,
        ]
      : []),
    ...(point.text.length > text
      ? [
          `item ${at + 1} of points has ${point.text.length} characters after its first line, more than the ${text} the user's page shows.`,
        ]
      : []),
  ]
}

/** Points given as text, and each reason to refuse them. Names differ, since an answer finds its point by name. */
function readPoints(given: readonly unknown[]): { points: PointText[]; problems: string[] } {
  const points = given.map(point => readPoint(typeof point === 'string' ? point : ''))
  const isCountRefused = points.length < MIN_POINTS || points.length > MAX_POINTS
  const repeats = points.flatMap((p, i) => {
    const first = points.findIndex(other => sameText(other.name, p.name))
    return p.name !== '' && first < i
      ? [`points ${first + 1} and ${i + 1} are both named "${p.name}": give each its own first line.`]
      : []
  })

  return {
    points,
    problems: [
      ...(isCountRefused
        ? [
            `points has ${points.length}, and a question takes ${MIN_POINTS} to ${MAX_POINTS}. Ask about one thing with options.`,
          ]
        : []),
      ...points.flatMap(pointProblems),
      ...repeats,
    ],
  }
}

function isGiven(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0

  return value !== undefined && value !== null && value !== '' && value !== false
}

/** The fields that give a question's choices, which its points take the place of. */
const CHOICE_FIELDS = ['options', 'option_notes', 'rec'] as const

/**
 * The `points` of a `record` call's `input`, null when it gives none. `isAskedByPoint` says the question has points
 * once recorded, so it needs no options. `before` are the open question's own.
 */
export function readRecordPoints(
  input: Readonly<Record<string, unknown>>,
  kind: Item['kind'],
  before: readonly Point[] | undefined,
): { points: PointText[] | null; isAskedByPoint: boolean; problems: string[] } {
  const none = { points: null, isAskedByPoint: false, problems: [] }
  if (!isGiven(input.points)) {
    const isKept = kind === 'question' && before !== undefined && !isGiven(input.options)
    return { ...none, isAskedByPoint: isKept, problems: isKept ? choiceProblems(input) : [] }
  }
  if (kind === 'task') return { ...none, problems: ['points are for a question. Give a task its steps.'] }
  if (!Array.isArray(input.points)) return { ...none, problems: ['points must be a list of texts.'] }
  const read = readPoints(input.points)

  return { points: read.points, isAskedByPoint: true, problems: [...read.problems, ...choiceProblems(input)] }
}

function choiceProblems(input: Readonly<Record<string, unknown>>): string[] {
  return CHOICE_FIELDS.filter(field => isGiven(input[field])).map(
    field => `a question with points takes no ${field}: the user answers each point with OK or a comment.`,
  )
}

/**
 * The points a question has after a record of it: the ones `input` gives, else its own. A point keeps the answer sent
 * on the point of the same name, its text when the record gives the name alone, and its preview unless the record gives
 * previews, one for each point in order. The previews of a record that gives options are for those. `pictures` are the copies the host made of its pictures.
 */
export function recordedPoints(
  input: Readonly<Record<string, unknown>>,
  before: readonly Point[] | undefined,
  pictures: PointPictures,
): Point[] | undefined {
  const given = Array.isArray(input.points) ? (input.points as PointText[]) : before
  if (given === undefined) return undefined
  const names = given.map(p => p.name)
  const isForOptions = !Array.isArray(input.points) && isGiven(input.options)
  const previews = Array.isArray(input.previews) && !isForOptions ? previewsOf(input, names).previews : null

  return given.map(({ name, text }) => {
    const old = before?.find(p => sameText(p.name, name))
    const shown: Omit<Point, 'name' | 'text' | 'answer'> =
      previews === null ? (old ?? {}) : copiedPreview(previews[name], pictures)
    const { preview, noPicture, beforePreview, opens } = shown
    const isNameOnly = text === '' && old !== undefined

    return {
      name,
      text: isNameOnly ? old.text : text,
      ...(preview ? { preview } : {}),
      ...(noPicture ? { noPicture } : {}),
      ...(beforePreview ? { beforePreview } : {}),
      ...(opens ? { opens } : {}),
      ...(old?.answer ? { answer: old.answer } : {}),
    }
  })
}

/** What a person can answer a question with, or about: the names of its points, else its options. */
export function choicesOf(item: { options: string[]; points?: readonly PointText[] }): string[] {
  return item.points?.map(p => p.name) ?? item.options
}
