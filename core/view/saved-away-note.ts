import type { AwayCall, AwayNote, AwaySentence, AwayWorkRead } from '../../types'

type Fields = Record<string, unknown>

const fieldsOf = (v: unknown): Fields | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null

const MAX_DATE_MS = 8.64e15

const isTime = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) <= MAX_DATE_MS

const isListOf = (v: unknown, isWhole: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(isWhole)

const KINDS: Record<AwaySentence['kind'], true> = { 'use-now': true, next: true, 'went-wrong': true }
const OUTCOMES: Record<AwayCall['outcome'], true> = { running: true, answered: true, failed: true }

const WORK_STATES: Record<AwayWorkRead['state'], true> = {
  open: true,
  'still-to-come': true,
  'in-use': true,
  dropped: true,
}

const isKeyOf = (v: unknown, keys: object): boolean => typeof v === 'string' && Object.hasOwn(keys, v)

function isPiece(v: unknown): boolean {
  const piece = fieldsOf(v)

  return piece !== null && isTime(piece.at) && typeof piece.text === 'string'
}

function isSentence(v: unknown): boolean {
  const x = fieldsOf(v)

  return (
    x !== null &&
    isKeyOf(x.kind, KINDS) &&
    typeof x.text === 'string' &&
    isListOf(x.cites, id => typeof id === 'string')
  )
}

function isWorkRead(v: unknown): boolean {
  const work = fieldsOf(v)
  if (work === null) return false
  const areTextsKnown = [work.id, work.facts].every(x => x === undefined || typeof x === 'string')

  return typeof work.name === 'string' && isKeyOf(work.state, WORK_STATES) && areTextsKnown
}

function isCall(v: unknown): boolean {
  const call = fieldsOf(v)

  return (
    call !== null &&
    isTime(call.askedAt) &&
    typeof call.turn === 'number' &&
    typeof call.isOnReturn === 'boolean' &&
    isKeyOf(call.outcome, OUTCOMES) &&
    (call.endedAt === undefined || isTime(call.endedAt))
  )
}

function isAnswer(v: unknown): boolean {
  const answer = fieldsOf(v)
  if (answer === null) return false
  const isPartialKnown = answer.isPartial === undefined || answer.isPartial === true
  const isReadKnown = answer.read === undefined || isListOf(answer.read, isWorkRead)
  const isMissKnown = answer.missesFrom === undefined || isTime(answer.missesFrom)
  const isCoverKnown = isTime(answer.coversTo) && isReadKnown && isMissKnown

  return isCoverKnown && isListOf(answer.sentences, isSentence) && isPartialKnown
}

/** Whether `v` is a whole `AwayNote`, as a session saves it. */
export function isAwayNote(v: unknown): v is AwayNote {
  const note = fieldsOf(v)
  if (note === null) return false
  const areAnswersWhole = [note.answer, note.held].every(x => x === null || isAnswer(x))
  const isCallKnown = note.call === null || isCall(note.call)

  const isSeenKnown = note.seenTo === undefined || isTime(note.seenTo)

  return isTime(note.since) && isListOf(note.pieces, isPiece) && areAnswersWhole && isCallKnown && isSeenKnown
}
