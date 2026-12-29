import { isAwayNote } from './saved-away-note'
import type { Absence, ActiveTurn, LastHere, Presence, TurnEnd, TypedTime } from '../../types'

type Fields = Record<string, unknown>

const MAX_DATE_MS = 8.64e15

const fieldsOf = (v: unknown): Fields | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const isTime = (v: unknown): v is number => isNumber(v) && Math.abs(v) <= MAX_DATE_MS

const isAbsentOr = (v: unknown, type: 'string' | 'number' | 'boolean') => v === undefined || typeof v === type

function isRunner(v: unknown): boolean {
  if (v === null) return true
  const runner = fieldsOf(v)
  if (runner === null) return false
  const isStartKnown = runner.startedAt === null || isTime(runner.startedAt)

  return isNumber(runner.pid) && isStartKnown && isAbsentOr(runner.machine, 'string')
}

function isActiveTurn(v: unknown): v is ActiveTurn {
  const t = fieldsOf(v)

  return t !== null && isNumber(t.turn) && isTime(t.at) && isRunner(t.runner) && isAbsentOr(t.id, 'string')
}

function isTypedTime(v: unknown): v is TypedTime {
  const typed = fieldsOf(v)

  return typed !== null && isTime(typed.at) && isTime(typed.since)
}

const HOW_ENDED: Record<TurnEnd['how'], true> = { finished: true, failed: true, cancelled: true }

function isTurnEnd(v: unknown): v is TurnEnd {
  const e = fieldsOf(v)

  return e !== null && isNumber(e.turn) && isTime(e.at) && typeof e.how === 'string' && Object.hasOwn(HOW_ENDED, e.how)
}

const STEP_STATES: readonly unknown[] = ['open', 'done', 'dropped'] satisfies NonNullable<LastHere['steps']>[string][]

function isLastHere(v: unknown): v is LastHere {
  const here = fieldsOf(v)
  if (here === null) return false
  const steps = fieldsOf(here.steps)
  const isStepsKnown = steps !== null && Object.values(steps).every(x => STEP_STATES.includes(x))
  const isGoalKnown = here.goalSetAt === null || isTime(here.goalSetAt)

  return isTime(here.at) && isGoalKnown && (here.steps === null || isStepsKnown)
}

function isAbsence(v: unknown): v is Absence {
  const { read, endedAt, note } = fieldsOf(v) ?? {}
  const isReadKnown = read === null || isLastHere(read)
  const isNoteWhole = note === undefined || isAwayNote(note)

  return isLastHere(v) && isReadKnown && isTime(endedAt) && isNoteWhole
}

/** `saved` when it is null or passes `isWhole`, null when it is damaged, and no field when it was never saved. */
function kept<K extends keyof Presence>(saved: Fields, key: K, isWhole: (v: unknown) => boolean): Partial<Presence> {
  const v = saved[key]
  if (v === undefined) return {}

  return { [key]: v === null || isWhole(v) ? v : null }
}

/**
 * The presence as `saved`, with what is damaged dropped, since the Status page reads inside these fields and draws
 * their times. `statedStep`, which a build of the Progress tab saved, goes too.
 */
export function savedPresence(saved: Partial<Presence> | undefined): Partial<Presence> {
  const { statedStep: _statedStep, ...fields } = fieldsOf(saved) ?? {}

  return {
    ...(fields as Partial<Presence>),
    ...kept(fields, 'turnStartedAt', isTime),
    ...kept(fields, 'lastReplyAt', isTime),
    ...kept(fields, 'lastTypedMessageAt', isTime),
    ...kept(fields, 'launchedAt', isTime),
    ...kept(fields, 'typedTime', isTypedTime),
    ...kept(fields, 'activeTurn', isActiveTurn),
    ...kept(fields, 'lastTurnEnd', isTurnEnd),
    ...kept(fields, 'lastHere', isLastHere),
    ...kept(fields, 'back', isAbsence),
    ...kept(fields, 'awayNote', isAwayNote),
  }
}
