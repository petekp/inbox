import { FINDING_GROUPS } from '../../core/view/help'
import { NEEDS_YOU_GROUPS } from '../../core/view/rows'
import type { Finding } from '../../types'
import { isSettledRow, type Block } from './blocks'

/** A group of Asks or of Finds. */
export type GroupKind = (typeof NEEDS_YOU_GROUPS)[number]['kind'] | Finding['kind']

type RowGroup = { kind: GroupKind; title: string }

/** The groups of Asks: questions, then tasks, then PRs. */
export const ASK_GROUPS = NEEDS_YOU_GROUPS

/** The groups of Finds: issues, then opportunities. */
export const FIND_GROUPS = (Object.keys(FINDING_GROUPS) as (keyof typeof FINDING_GROUPS)[]).map(kind => ({
  kind,
  title: FINDING_GROUPS[kind].title,
}))

/** How many of `rows` count in their heading: every one but those a press settled. */
export const openCount = (rows: readonly Block[]): number => rows.filter(b => !isSettledRow(b)).length

/** A group's heading, with the count that waits. */
export const groupHeading = ({ kind, title }: RowGroup, count: number): Block => ({
  kind: 'heading',
  id: `group ${kind}`,
  text: title,
  count: count > 0 ? count : null,
  mark: null,
  buttons: [],
  isLabel: false,
})
