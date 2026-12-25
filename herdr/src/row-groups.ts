import { FINDING_GROUPS } from '../../core/view/help'
import { NEEDS_YOU_GROUPS } from '../../core/view/rows'
import type { FoldKind } from '../../types'
import type { Block, Mark } from './blocks'

type RowGroup = { kind: FoldKind; title: string; mark: Mark }

/** The groups of Asks: questions, then tasks. */
export const ASK_GROUPS = NEEDS_YOU_GROUPS.map(({ kind, list, title, mark }) => ({
  kind,
  list,
  title,
  mark: { text: mark.mark, tone: mark.tone, isRunning: false } as Mark,
}))

/** The groups of Finds: issues, then opportunities. */
export const FIND_GROUPS = (Object.keys(FINDING_GROUPS) as (keyof typeof FINDING_GROUPS)[]).map(kind => ({
  kind,
  title: FINDING_GROUPS[kind].title,
  mark: { text: FINDING_GROUPS[kind].mark, tone: FINDING_GROUPS[kind].tone, isRunning: false } as Mark,
}))

/** A group's heading, with the count that waits. */
export const groupHeading = ({ kind, title, mark }: RowGroup, count: number): Block => ({
  kind: 'heading',
  id: `group ${kind}`,
  text: title,
  count: count > 0 ? count : null,
  mark,
  buttons: [],
  isLabel: false,
})
