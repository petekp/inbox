import { arePointAnswers } from '../../core/domain/point-answers'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import { MAX_REPLY_LENGTH } from '../submission-id'
import { isScopeId } from '../view-limits'

export type PressRequest = {
  operation?: string
  recover?: boolean
  viewer?: string
  session?: string
  key: string
  text: string
  shownSince: number
}

export function readPressRequest(value: unknown): PressRequest {
  if (!value || typeof value !== 'object') throw new Error('A press must be an object.')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(k => !['operation', 'recover', 'viewer', 'session', 'key', 'text', 'shownSince'].includes(k)))
    throw new Error('Unknown press field.')
  if (typeof v.key !== 'string' || !/^[a-f0-9]{64}$/.test(v.key)) throw new Error('Invalid action.')
  if (typeof v.text !== 'string') throw new Error('Invalid reply.')
  if (typeof v.shownSince !== 'number' || !Number.isFinite(v.shownSince) || v.shownSince < 0)
    throw new Error('Invalid viewing time.')
  if (
    v.session !== undefined &&
    (typeof v.session !== 'string' || (!/^[a-f0-9]{64}$/.test(v.session) && !isScopeId(v.session)))
  )
    throw new Error('Invalid session.')
  if (v.viewer !== undefined && (typeof v.viewer !== 'string' || !/^[\w-]{16,100}$/.test(v.viewer)))
    throw new Error('Invalid viewer.')
  if (
    v.operation !== undefined &&
    (typeof v.operation !== 'string' || !/^[a-f0-9]{32}$/.test(v.operation) || typeof v.session !== 'string')
  )
    throw new Error('Invalid operation identity.')
  if (v.recover !== undefined && typeof v.recover !== 'boolean') throw new Error('Invalid recovery request.')
  return {
    recover: v.recover === true,
    operation: v.operation as string | undefined,
    viewer: v.viewer as string | undefined,
    session: v.session as string | undefined,
    key: v.key,
    text: v.text,
    shownSince: v.shownSince,
  }
}


function answersIn(text: string) {
  let answers: unknown = null
  try {
    answers = JSON.parse(text)
  } catch {
    // Text that is not JSON holds no answers.
  }
  if (!arePointAnswers(answers)) throw new Error('The answers could not be read.')

  return answers
}

/** `press` with the words or answers of a request in it, or why it cannot be sent. */
export function applyPressText(
  press: RowPress | PrPress,
  text: string,
): { press: RowPress | PrPress } | { refused: string } {
  if (press.action === 'type') {
    if (text.length > MAX_REPLY_LENGTH) throw new Error('Reply must be at most 8,000 characters.')
    if (!text.trim()) return { refused: 'Write a reply first.' }
    return { press: { ...press, text } }
  }
  if (press.action === 'answer-points') {
    const answers = answersIn(text)
    if (Object.keys(answers).length === 0) return { refused: 'Answer a point first.' }
    return { press: { ...press, answers } }
  }
  if (text !== '') throw new Error('This action does not accept reply text.')
  return { press }
}
