import { bodyKey } from './body-lines'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'

/** A row's title, and what each of its answers and steps sends and how it draws, in order, folded ones too. */
export type Asks = { title: string; answers: string }

export const asksOf = (row: RowBlock): Asks => ({
  title: row.title,
  answers: JSON.stringify(
    row.buttons.flatMap(({ id, role, does, emphasis }) =>
      (role === 'answer' || role === 'step') && does.is === 'press' ? [[id, does.press, emphasis]] : [],
    ),
  ),
})

/** Whether two draws of a row ask the same: one title, and answers and steps that send the same. */
export const isSameAsk = (was: Asks, now: Asks): boolean => was.title === now.title && was.answers === now.answers

/** A row's lines of buttons, and its text field, which takes the place of one. */
const buttonLines = (r: RowBlock): string[] => [
  ...r.body.filter(l => l.optionIds !== undefined).map(bodyKey),
  ...(r.field ? ['field'] : []),
]

/** Whether one list is the other with a run of lines added. */
function isRunAdded(a: readonly string[], b: readonly string[]): boolean {
  const [few, many] = a.length < b.length ? [a, b] : [b, a]
  let head = 0
  while (head < few.length && few[head] === many[head]) head++
  const tail = few.length - head

  return tail === 0 || few.slice(head).every((l, i) => l === many[many.length - tail + i])
}

/**
 * Whether the agent changed what an open row offers from `was` to `b`, so its lines fade to the new ones as a form
 * change's do: the row asks something else, or other lines of buttons stand in place of the ones it drew. A run of lines
 * that only comes or goes has its own box (`stepBodies`), and an open text field keeps the row as it is.
 */
export function isRewritten(was: RowBlock, b: RowBlock): boolean {
  const isOpenOnBoth = isOpenRow(was) && isOpenRow(b) && was.settled === null && b.settled === null
  if (!isOpenOnBoth || b.field !== null) return false
  const [before, after] = [buttonLines(was), buttonLines(b)]
  if (before.length === 0 || after.length === 0) return false
  const isOtherLayout = before.length !== after.length && !isRunAdded(before, after)

  return isOtherLayout || !isSameAsk(asksOf(was), asksOf(b))
}
