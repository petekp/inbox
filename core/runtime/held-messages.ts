import type { Delivery, LastAction, Session } from '../../types'
import { pressedEarlierLine } from '../domain/inbox-text'
import { isPressedBefore } from '../domain/presence'
import { pressesIn } from '../view/held-pr-press'
import { isHeldSend } from '../view/pressed'

/** Whether row `id`'s held message is an answer that can share a message with other answers. A Codex dialog reads its reply only as a whole message. */
function isJoinableAnswer(s: Session, id: string, last: LastAction): boolean {
  if (last.kind !== 'mark' || last.delivery?.state !== 'held' || last.delivery.by?.action !== 'answer') return false
  const closed = s.ledger.closed.findLast(c => c.id === id && c.at === last.at)

  return closed?.how === 'answered' && !closed.item?.dialog
}

/** Whether the agent can read row `id`'s held message beside another. A Codex dialog reads its reply only as a whole message. */
export function canGoBeside(s: Session, id: string, last: LastAction): boolean {
  const closed = s.ledger.closed.findLast(c => c.id === id && c.at === last.at)

  return last.delivery?.state === 'held' && !closed?.item?.dialog
}

type HeldRow = { id: string; last: LastAction; held: { message: string } }

/**
 * The messages of `rows` as one, each press's once, with a line under those the person pressed before the last message they typed. When
 * they go beside a typed message, `typedBefore` is when the person typed the one before that, which the line is about.
 */
export function orderedMessage(s: Session, rows: HeldRow[], typedBefore: number | null): string {
  const typed = s.presence.typedTime
  const isBeforeLast = (at: number) => (typedBefore === null ? !!typed && isPressedBefore(typed, at) : at < typedBefore)
  const isEarlier = ({ id, last }: HeldRow) => isBeforeLast(last.at) && canGoBeside(s, id, last)
  const lastOf = Object.fromEntries(rows.map(({ id, last }) => [id, last]))
  const leads = new Set(pressesIn(lastOf, Object.keys(lastOf)).map(([lead]) => lead))
  const messages = rows.filter(row => leads.has(row.id))
  const earlier = messages.filter(isEarlier)
  const later = messages.filter(row => !isEarlier(row))
  const line = earlier.length > 0 ? [pressedEarlierLine(earlier.length)] : []

  return [...earlier.map(row => row.held.message), ...line, ...later.map(row => row.held.message)].join('\n')
}

/**
 * The held messages that are due, each as the rows that share it. Answers wait until none is still held for Cancel,
 * then go as one message, one line each, so the agent reads every answer as the person's own words in one prompt. When
 * `waitOf` says they wait for the turn, each goes as its own message, in the order they were pressed. One that waits for
 * the person's next message is never due. A host with no `waitsFor` marks those rows itself.
 */
export function dueSends(
  s: Session,
  now: number,
  applied: ReadonlySet<string>,
  waitOf: (held: Extract<Delivery, { state: 'held' }>) => 'turn' | 'message' | null,
): string[][] {
  const waitsFor = (a: LastAction, what: 'turn' | 'message') =>
    a.delivery?.state === 'held' && waitOf(a.delivery) === what
  const held = Object.entries(s.lastActions).filter(
    ([, a]) => isHeldSend(a) && !waitsFor(a, 'message') && (!a.commandId || applied.has(a.commandId)),
  )
  const isDue = (a: LastAction) => a.delivery?.state === 'held' && a.delivery.until <= now
  const answers = held.filter(([id, a]) => isJoinableAnswer(s, id, a)).sort(([, a], [, b]) => a.at - b.at)
  const joined = new Set(answers)
  const others = pressesIn(
    s.lastActions,
    held.filter(row => !joined.has(row) && isDue(row[1])).map(([id]) => id),
  )
  const areAnswersDue = answers.length > 0 && answers.every(([, a]) => isDue(a))
  const due = areAnswersDue ? [...others, answers.map(([id]) => id)] : others
  if (!held.some(([, a]) => waitsFor(a, 'turn'))) return due
  const pressedAt = ([lead = '']: string[]) => s.lastActions[lead]?.at ?? 0

  return pressesIn(s.lastActions, due.flat()).sort((a, b) => pressedAt(a) - pressedAt(b))
}
