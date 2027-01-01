// A row's draft has two parts: the words of a reply, and the answers to a question's points. A reply sends one of them.

import type { Draft, DraftPointAnswer, SentReply } from '../../types'
import { answerKey, givenAnswers, isSameAnswer, isSameAnswers, withoutBlanks } from '../domain/point-answers'
import { hasAnswers, hasWords } from './timing'

export type SentPart = Pick<SentReply, 'text' | 'points'>
export type DraftParts = Pick<Draft, 'text' | 'points'>

export function isSamePart(a: SentPart, b: SentPart): boolean {
  if (a.points === undefined || b.points === undefined) return a.points === b.points && a.text === b.text

  return isSameAnswers(a.points, b.points)
}

/** Whether `draft` holds something in the part `sent` came from. */
export const holdsPart = (draft: Draft | undefined, sent: SentPart): boolean =>
  draft !== undefined && (sent.points ? hasAnswers(draft) : draft.text.trim() !== '')

/** Whether `draft` still holds just what `sent` carried. */
export const holdsSent = (draft: DraftParts | undefined, sent: SentPart): boolean =>
  draft !== undefined &&
  isSamePart({ text: draft.text.trim(), ...(sent.points ? { points: givenAnswers(draft.points) } : {}) }, sent)

/** `draft`, or undefined when it holds no words and no answer the person took back. */
export const orNoDraft = (draft: Draft): Draft | undefined =>
  hasWords(draft) || Object.keys(draft.tookBack ?? {}).length > 0 ? draft : undefined

/** `draft` without the part `sent` came from, or undefined when that leaves nothing. */
export function withoutPart(draft: Draft | undefined, sent: Pick<SentPart, 'points'>): Draft | undefined {
  if (draft === undefined) return undefined
  const { points, seed: _seed, ...rest } = draft

  return orNoDraft(sent.points ? { ...draft, points: {} } : { ...rest, text: '', ...(points ? { points } : {}) })
}

/** Whether `answer` to point `name` is the one that `points`, as sent, had for it. */
function isAsSent(points: NonNullable<SentPart['points']>, name: string, answer: DraftPointAnswer): boolean {
  const sentTo = points[answerKey(points, name) ?? name]

  return sentTo !== undefined && isSameAnswer(sentTo, answer)
}

/** Whether `draft` still holds some of what `sent` carried: its words, or one of its answers. */
export const holdsSomeSent = (draft: DraftParts | undefined, sent: SentPart): boolean => {
  const { points } = sent

  return points
    ? Object.entries(draft?.points ?? {}).some(([name, answer]) => isAsSent(points, name, answer))
    : holdsSent(draft, sent)
}

/**
 * `draft` without what `sent` carried, or `draft` itself when it holds none of it. Words changed since stay, and so does
 * each answer to a point that was given since.
 */
export function withoutSent(draft: Draft | undefined, sent: SentPart): Draft | undefined {
  if (draft === undefined) return undefined
  if (!holdsSomeSent(draft, sent)) return draft
  const { points } = sent
  if (!points) return withoutPart(draft, sent)
  const left = Object.entries(draft.points ?? {}).filter(([name, answer]) => !isAsSent(points, name, answer))

  return orNoDraft({ ...draft, points: Object.fromEntries(left) })
}

/**
 * `draft` with what `sent` carried in its part again. Answers given since stay over the ones sent. A draft that has
 * nothing else dates from `since`.
 */
export function withPart(draft: Draft | undefined, sent: SentPart, since: number): Draft {
  if (sent.points)
    return { text: '', since, ...draft, points: { ...sent.points, ...withoutBlanks(draft?.points ?? {}) } }

  return { ...(withoutPart(draft, sent) ?? { since }), text: sent.text }
}

/** `drafts` with `draft` as row `row`'s, or with none for it. */
export function withDraft(drafts: Record<string, Draft>, row: string, draft: Draft | undefined): Record<string, Draft> {
  const { [row]: _before, ...others } = drafts

  return draft === undefined ? others : { ...others, [row]: draft }
}
