import { feedbackText } from '../../core/view/feedback'
import type { Block, Button } from './blocks'
import { isButtonOut, isUndelivered, outAction, resultLine } from './out'
import type { Out, RowLine } from './out'
import type { PressLine } from './press-line'
import type { PressQueue } from './press-queue'

/** What the last press of `open` did, or that it is under way. Other presses on the question say nothing here. */
function openedLine(open: Button, outs: readonly Out[], lines: Record<string, RowLine>): PressLine | null {
  const press = open.does.is === 'press' ? open.does.press : null
  if (press === null || !('id' in press)) return null
  const action = outAction(press)
  const out = outs.find(o => o.rowId === press.id && o.action === action)
  if (out?.result) return resultLine(out.result, out.machine)
  if (out?.pending) return { text: feedbackText(out.pending, 'herdr'), tone: 'muted' }
  const line = lines[press.id]

  return line?.source.is === 'local' && line.source.result.action === action ? line : null
}

/** The page of question `id`'s points with the look's presses drawn, as `drawOuts` draws them on a row. */
export function drawPointsOuts(
  blocks: Block[],
  id: string,
  queue: Pick<PressQueue, 'outs' | 'lines' | 'isRepeated'>,
): Block[] {
  const { outs, lines } = queue
  const last = lines[id]
  const isTold = last !== undefined && (isUndelivered(last) || last.source.is === 'unconfirmed')
  const isRepeat = ({ does }: Button) => does.is === 'press' && queue.isRepeated(does.press)

  return blocks.map((b): Block => {
    if (b.kind === 'pointsEnd')
      return {
        ...b,
        buttons: b.buttons.map(x => (isRepeat(x) ? { ...x, isOut: true } : x)),
        note: isTold ? last.text : b.note,
      }
    if (b.kind !== 'point') return b
    const open = b.buttons.find(x => x.does.is === 'press')
    if (open?.does.is !== 'press') return b
    const isOut = isButtonOut(outs, open.does.press)

    return {
      ...b,
      buttons: b.buttons.map(x => (x === open && isOut ? { ...x, isOut } : x)),
      feedback: openedLine(open, outs, lines) ?? b.feedback,
    }
  })
}
