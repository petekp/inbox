import { isOpenRow, isSettledRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import type { FormSwap } from './form-swap'

/** The lines an open row draws under its title, in its panel: its body, its buttons, its field and its warning. */
const panelLinesOf = (r: RowBlock): string =>
  JSON.stringify([
    r.body.map(l => [l.part, l.lead, l.text, l.optionIds]),
    r.buttons.map(b => [b.id, b.label]),
    r.field !== null,
    r.warning ?? null,
    r.connector ?? null,
    r.sideBySide ?? null,
  ])

/**
 * Whether a change whose old lines still fade out, `s`, turns back to them: the row's block, `b`, is the form `s`
 * leaves, settled or not, open or not, and an open one draws the same panel, so the box still holds its height.
 */
export const isBackTo = (s: FormSwap | null, b: Block): boolean =>
  s?.inAt === null &&
  b.kind === 'row' &&
  isSettledRow(s.from) === isSettledRow(b) &&
  s.from.settled?.label === b.settled?.label &&
  isOpenRow(s.from) === isOpenRow(b) &&
  (!isOpenRow(b) || panelLinesOf(s.from) === panelLinesOf(b))
