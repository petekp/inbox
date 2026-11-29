import { isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import type { FormSwap } from './form-swap'

export const isSettledRow = (b: Block | undefined): boolean => b?.kind === 'row' && b.settled !== null

/** What a row's form draws under its title that sets that part's height: its body, its buttons, its field and its warning. */
const linesOf = (r: RowBlock): string =>
  JSON.stringify([
    r.body.map(l => [l.part, l.lead, l.text, l.tree, l.optionId]),
    r.buttons.map(b => [b.id, b.label]),
    r.field !== null,
    r.warning ?? null,
    r.sideBySide ?? null,
  ])

/**
 * Whether a change whose old lines still fade out, `s`, turns back to them: the row's block, `b`, is the form `s`
 * leaves, settled or not, open or not, and draws the same lines under its title, so the box still holds its height.
 */
export const isBackTo = (s: FormSwap | null, b: Block): boolean =>
  s?.inAt === null &&
  b.kind === 'row' &&
  isSettledRow(s.from) === isSettledRow(b) &&
  isOpenRow(s.from) === isOpenRow(b) &&
  linesOf(s.from) === linesOf(b)
