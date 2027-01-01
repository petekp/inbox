import { arePointAnswers } from '../../core/domain/point-answers'
import type { RowPress } from '../../core/domain/presses'
import type { PointAnswer } from '../../types'
import type { PrPress } from '../../core/view/pr-press'
import { MAX_REPLY_LENGTH } from '../submission-id'
import { isScopeId } from '../view-limits'
import { kindOf } from '../../core/domain/point-opens'
import { pointFilePath } from './point-pictures'
import { pressFile } from '../../core/remote/herdr-press-file'
import { isRemoteCommandPress, MAX_ANSWERS } from '../../core/remote/remote-press'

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

/**
 * The answers in `text`, by point name. A device names the file it answered on, and the host saves its path. Null when
 * it says OK to a file that no view has shown it. A comment on such a file goes without it, and keeps its words. A place
 * on such a picture stays out.
 */
function answersIn(text: string): Record<string, PointAnswer> | null {
  let answers: unknown = null
  try {
    answers = JSON.parse(text)
  } catch {
    // Text that is not JSON holds no answers.
  }
  if (!arePointAnswers(answers)) throw new Error('The answers could not be read.')

  const given: Record<string, PointAnswer> = {}
  for (const [name, { comment, on, spot }] of Object.entries(answers)) {
    const { text: words, preview } = on
    const path = !preview || kindOf(preview) === 'link' ? preview : pointFilePath(preview)
    if (path === null && comment === null) return null
    const picture = spot?.picture ? pointFilePath(spot.picture) : undefined
    const place = spot && picture !== null ? { spot: { ...spot, ...(picture ? { picture } : {}) } } : {}
    given[name] = { comment, on: { text: words, ...(path ? { preview: path } : {}) }, ...place }
  }

  return given
}

/** The most bytes a host reads of one press. */
const MAX_COMMAND_BYTES = 64 * 1024

/** Why no host would take `command`, which holds `press`, or null when one would. */
export function commandProblem(command: string, press: RowPress | PrPress): string | null {
  if (Buffer.byteLength(command, 'utf8') > MAX_COMMAND_BYTES)
    return 'This action is too large to send. Your reply is kept.'
  if (!isRemoteCommandPress(press)) return 'This app cannot send this action. Press it in the agent’s own Inbox.'
  return pressFile(command).ok ? null : 'This changed before your press. Refresh and try again.'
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
    if (answers === null) return { refused: 'This changed before your press. Refresh and try again.' }
    const given = Object.values(answers)
    if (given.length === 0) return { refused: 'Answer a point first.' }
    if (given.length > MAX_ANSWERS) return { refused: `Send at most ${MAX_ANSWERS} answers at once.` }
    if (given.some(({ comment }) => (comment?.length ?? 0) > MAX_REPLY_LENGTH))
      return { refused: 'A comment must be at most 8,000 characters.' }
    return { press: { ...press, answers } }
  }
  if (text !== '') throw new Error('This action does not accept reply text.')
  return { press }
}
