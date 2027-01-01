import type { Finding, Item, LastAction, Turns } from '../../types'
import { isMessagePress, pressesOf } from './kept-presses'
import { isAwaitingReply } from './last-actions'
import { hasUnansweredPoint } from './point-answers'
import { canonical } from './preconditions'
import type { SummaryAsk } from './session-tree'
import { shortHash } from './short-hash'

/**
 * A hash of what `entry` asks of the person and the answers it offers. It leaves out what only explains them, such as
 * its context and its options' notes, and the answers the person sent.
 */
export function askedOf(entry: Item | Finding): string {
  if ('title' in entry) return shortHash(canonical([entry.kind, entry.title, entry.detail, entry.path]))
  const { kind, ask, options, points, instructions, helps } = entry
  const parts = points?.map(({ name, text, preview }) => [name, text, preview])
  const steps = kind === 'task' ? [instructions, helps] : []

  return shortHash(canonical([kind, ask, options, parts, steps]))
}

const isResponsePress = (press: LastAction): boolean => isMessagePress(press) || press.action === 'check-rerun'

/**
 * When the person last responded to the row whose last press is `last`, or null when they only opened or copied
 * something of it. An answer, a reply, Explain, Discuss, Fix and any other press that sends the agent a message are
 * responses, also while the message waits and once it failed. So is a check's Re-run.
 */
export function respondedAt(last: LastAction | undefined): number | null {
  if (last === undefined) return null
  const times = pressesOf(last).flatMap(press => (isResponsePress(press) ? [press.at] : []))
  const hasSentAnswers = (last.earlierSends ?? []).length > 0
  if (times.length === 0 && !hasSentAnswers) return null

  return Math.max(...times, ...(hasSentAnswers ? [last.at] : []))
}

const OPENS_OR_UNDOES: ReadonlySet<string> = new Set([
  'show-explanation',
  'previews',
  'thread-open',
  'log',
  'open-result',
  'undo',
  'discard',
])

/** Whether `action`, a press's action id, responds to its row. A press that only opens something or undoes does not. */
export const isResponse = (action: string): boolean => !OPENS_OR_UNDOES.has(action) && !action.startsWith('open-point-')

const isStepPress = ({ action }: LastAction): boolean => action.startsWith('step-')

/** Whether the agent replied to `press`, and `press` leaves its row to answer: Explain, Discuss, or a task's step. */
function isOverWithRowOpen(press: LastAction, turns: Turns): boolean {
  const leavesRowOpen = press.action === 'explain' || press.action === 'discuss' || isStepPress(press)
  const hasArrived = (press.delivery?.state ?? 'arrived') === 'arrived'

  return leavesRowOpen && hasArrived && !isAwaitingReply(press, turns)
}

/** Whether `entry` still asks what it asked at the press `last`. */
const isAsAsked = (last: LastAction | undefined, entry: Item | Finding | null): boolean =>
  last?.asked === undefined || entry === null || last.asked === askedOf(entry)

/**
 * Whether the person responded to `entry` as it reads now, so it does not open by itself. Explain, Discuss and a task's
 * step count only until the agent's reply. Once the agent asks something else in it, it is new to them again.
 */
export function hasResponded(last: LastAction | undefined, entry: Item | Finding | null, turns: Turns): boolean {
  const hasSentAnswers = (last?.earlierSends ?? []).length > 0
  const isResponded = pressesOf(last).some(press => isResponsePress(press) && !isOverWithRowOpen(press, turns))

  return (isResponded || hasSentAnswers) && isAsAsked(last, entry)
}

/** The presses that ask the agent about a row and leave its question to answer. */
const ASKS_ABOUT_ROW: ReadonlySet<string> = new Set(['explain', 'compare', 'discuss'])

/** Whether the latest message the person sent about a question or task asks about it, and so leaves it to answer. */
export function isAskedAbout(last: LastAction | undefined): boolean {
  const press = pressesOf(last).find(isMessagePress)

  return press !== undefined && ASKS_ABOUT_ROW.has(press.action)
}

/**
 * Whether question or task `entry` needs nothing from the person for now: they answered it as it reads now, or their
 * message about it is still on its way. An answer that failed, or that nothing says arrived, leaves it waiting, as does
 * one for only some of its points. So does a task's step, which the agent has while the row is handed off.
 */
export function isAnswered(last: LastAction | undefined, entry: Item | null): boolean {
  const press = pressesOf(last).find(isMessagePress)
  if (press === undefined || !isAsAsked(last, entry)) return false
  const state = press.delivery?.state ?? 'arrived'
  if (state === 'held' || state === 'queued') return true
  const hasMoreToAnswer = isStepPress(press) || (entry !== null && hasUnansweredPoint(entry))

  return state === 'arrived' && !ASKS_ABOUT_ROW.has(press.action) && !hasMoreToAnswer
}

/** `hasResponded` for a question, task or stop as another session's summary gives it. Resume is a stop's response. */
export const hasAskResponse = (ask: Pick<SummaryAsk, 'hasResponse' | 'lastResume'>): boolean =>
  ask.hasResponse === true || Boolean(ask.lastResume)
