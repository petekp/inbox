import { isDoneResult, isFailure } from '../../core/view/feedback'
import { resultKey, type GoalResultView } from '../../core/view/goal-result-view'
import type { GoalResult } from '../../types'
import { button, type Button, type Does, type Tone } from './blocks'
import type { PressLine } from './press-line'

/** What a met goal made: its picture with the button on its corner, or the button alone. */
export type ResultBlock = {
  kind: 'result'
  id: string
  givenAt: number
  opens: GoalResultView['opens']
  words: GoalResultView['words']
  /** The picture's file on the session's computer with its size, and the look's own copy, null until it is made. */
  picture: (NonNullable<GoalResult['picture']> & { copy: string | null }) | null
  buttons: [Button]
  /** Why the last press opened nothing, under the picture. */
  note: { text: string; tone: Tone } | null
}

export function resultBlock(result: GoalResultView): ResultBlock {
  const { id, givenAt, opens, words, picture, key, effects, note } = result
  const press: Does = { is: 'press', press: { action: 'open-result', id }, effects, kind: 'local' }

  return {
    kind: 'result',
    id,
    givenAt,
    opens,
    words,
    picture: picture && { ...picture, copy: null },
    buttons: [
      {
        ...button(`${id} open`, key.label, key.emphasis, press),
        ...(key.outLabel === undefined ? {} : { outLabel: key.outLabel }),
        isOut: key.isOut === true,
      },
    ],
    note,
  }
}

/**
 * `b` with how its press went, as `line` says, before the session publishes it. A press still on its way keeps its
 * button out. Once the look gave up on the session's host, a server that did not answer is why nothing opened.
 */
export function withResultLine(b: ResultBlock, line: PressLine | null): ResultBlock {
  const [open] = b.buttons
  const ran = line?.ran
  if (ran !== undefined) {
    const { label } = resultKey(b.words, { is: 'local', result: ran }).key
    return { ...b, buttons: [{ ...open, label }], note: null }
  }
  const source = line?.source ?? null
  if (line === null || source === null) return b
  if (isDoneResult(source))
    return { ...b, buttons: [{ ...open, label: resultKey(b.words, source).key.label }], note: null }
  const isOver = isFailure(source) || source.is === 'unconfirmed'

  return isOver ? { ...b, note: { text: line.text, tone: line.tone } } : b
}
