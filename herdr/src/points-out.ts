import { localEffects } from '../../core/domain/help-steps'
import type { Feedback } from '../../core/view/feedback'
import { pointOpenedLine } from '../../core/view/points-page'
import type { PointsPage, PointsSend, PointView } from '../../core/view/points-page'
import { allRows } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { button } from './blocks'
import type { Button } from './blocks'
import { isButtonOut, isUndelivered, outAction } from './out'
import type { PressLine } from './press-line'
import type { PressQueue } from './press-queue'

type Queue = Pick<PressQueue, 'outs' | 'lines' | 'isRepeated'>

type OpenButton = NonNullable<PointView['open']>

/** What the last press of `open` did, or that it is under way. Other presses on the question say nothing here. */
function openedLine({ press, note }: OpenButton, point: string, id: string, { outs, lines }: Queue): PressLine | null {
  const action = outAction(press)
  const out = outs.find(o => o.rowId === id && o.action === action)
  const lineOf = (f: Feedback) => pointOpenedLine(f, point, 'herdr', out?.machine ?? null)
  if (out?.result) return lineOf({ is: 'local', result: out.result })
  if (out?.pending) return lineOf(out.pending)
  const source = lines[id]?.source
  const isOwn = source?.is === 'local' && source.result.action === action

  return isOwn ? lineOf(source) : note
}

/** The button that opens what is behind the point on screen, and what its last press did. */
export type PointOpening = { button: Button; line: PressLine | null }

export function openingOf({ id, points, at }: PointsPage, view: SessionView, queue: Queue): PointOpening | null {
  const point = points[at]
  const open = point?.open
  const row = allRows(view).find(r => r.id === id)
  if (!open || !row) return null
  const { label, press } = open
  const does = { is: 'press', press, effects: localEffects(row, press), kind: 'local' } as const
  const isOut = open.isOut || isButtonOut(queue.outs, press)

  return {
    button: { ...button('point open', label, 'normal', does), isOut },
    line: openedLine(open, point.name, id, queue),
  }
}

/** `page` with the look's own presses: a send that repeats one under way does nothing, and one that failed says why. */
export function withSends(page: PointsPage, queue: Queue): PointsPage {
  const last = queue.lines[page.id]
  const isTold = last !== undefined && (isUndelivered(last) || last.source.is === 'unconfirmed')
  const unlessRepeated = (s: PointsSend): PointsSend =>
    s.press !== null && queue.isRepeated(s.press) ? { ...s, press: null } : s

  return {
    ...page,
    send: unlessRepeated(page.send),
    allGood: page.allGood && unlessRepeated(page.allGood),
    note: isTold ? (last.above ?? last).text : page.note,
  }
}
