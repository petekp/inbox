// The end of a send of answers. The host can take the answers before the page has read the session that shows them.

import { isSameAnswer } from '../../core/domain/point-answers'
import { allRows } from '../../core/view/rows'
import { latestIn } from '../../core/view/ui-controller-sent-reply'
import type { PointAnswer } from '../../types'
import { eventOf, stepped, viewOf } from './points-session'
import type { Move, Press, Session } from './points-session'

/** The confirmed sends that no read has shown yet, as the move that ended each, by session and press. */
const unread = new Map<string, Move>()

const keyOf = ({ session, pressId }: Pick<Move, 'session' | 'pressId'>) => `${session}:${pressId}`

export const forgetEnds = (): void => unread.clear()

/** Whether the session that `at` read still offers an answer of send `pressId` as if nobody had sent it. */
function isUnread({ ui, known }: Session, pressId: number, now: number): boolean {
  const out = ui.pressesOut[pressId]
  const sent = out ? ui.sentReplies[out.rowId] : undefined
  if (!out || !sent?.points || sent.pressId !== pressId) return false
  const view = viewOf({ ui, known }, now)
  const latest = latestIn(view, out.rowId)
  const isShown = (name: string) => (latest[name]?.at ?? -Infinity) > (sent.atBefore ?? -Infinity)

  return !Object.keys(sent.points).every(isShown) && allRows(view).some(row => row.id === out.rowId)
}

/** Whether `move` confirms a send whose answers the page would offer again, so its end waits for the read that shows them. */
export function waitsForRead(at: Session, move: Move, now: number): boolean {
  const isConfirmed = move.type === 'press-settled' && move.text === '' && !move.isOn
  if (!isConfirmed || !isUnread(at, move.pressId, now)) return false
  unread.set(keyOf(move), move)

  return true
}

/** `before` with each confirmed send ended that it has read since. */
export function withReadEnds(before: Session, now: number): Session {
  let at = before
  for (const [key, move] of unread) {
    if (move.session !== at.known.sent.session || isUnread(at, move.pressId, now)) continue
    unread.delete(key)
    at = stepped(at, eventOf(at.ui, viewOf(at, now), move), now).at
  }

  return at
}

/**
 * `press` as it goes out from the session that `at` read, without the answers the host has taken since the person pressed
 * Send. A send can wait behind another press until an earlier one, whose answer was lost, shows as taken.
 */
export function asDue(at: Session, press: Press, now: number): Press {
  if (press.action !== 'answer-points') return press
  const latest = latestIn(viewOf(at, now), press.row)
  const isTaken = ([name, answer]: [string, PointAnswer]) => {
    const last = latest[name]

    return last !== undefined && last.went !== 'lost' && isSameAnswer(last.answer, answer)
  }
  const answers = Object.entries(JSON.parse(press.text) as Record<string, PointAnswer>)
  const due = answers.filter(answer => !isTaken(answer))

  return { ...press, text: JSON.stringify(Object.fromEntries(due)), isTaken: due.length === 0 }
}
