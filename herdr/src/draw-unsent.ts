import type { SessionKey } from '../../core/domain/session-tree'
import { unsentLines } from '../../core/view/scoped-nothing'
import type { ScopedView } from '../../core/view/scoped-view'
import { isKeyStop, type Block } from './blocks'
import type { CoordinatorRows } from './draw-coordinator'
import { workBlock } from './draw-projects'
import type { ScopedDrawResult } from './draw-scoped'

/** A line for each session that holds a message for the person's next one, which opens its page, then the count of the rest. */
export function unsentBlocks(
  view: Pick<ScopedView, 'unsent'>,
  selectedKey: string | null,
  ownKey?: SessionKey,
): Block[] {
  const { named, rest } = unsentLines(view, ownKey)
  const line = { isLink: true, isWorking: false }
  const lines = named.map(({ sessionKey, text }) => {
    const id = `unsent ${sessionKey}`
    return workBlock({ ...line, id, text, opens: sessionKey, isSelected: id === selectedKey })
  })

  return [...lines, ...(rest === null ? [] : [workBlock({ ...line, id: 'unsent rest', text: rest })])]
}

/** `lines`, each marked when one of `others` also opens its session, or when the cursor is on another line. */
export function besideLines(lines: readonly Block[], others: readonly Block[], selectedKey: string | null): Block[] {
  const opened = new Set(others.flatMap(b => (b.kind === 'work' || b.kind === 'project' ? [b.opens] : [])))

  return lines.map(b => {
    if (b.kind !== 'work' || b.opens === null) return b
    const isCursorElsewhere = selectedKey !== null && selectedKey !== b.id
    return { ...b, isMarkedElsewhere: isCursorElsewhere || opened.has(b.opens) }
  })
}

/** Whether the cursor is on one of `lines`. */
export const isOnLine = (lines: readonly Block[], selectedKey: string | null): boolean =>
  lines.some(b => isKeyStop(b) && b.id === selectedKey)

/**
 * `runs` with those lines on a coordinator's empty Asks, in place of the empty tab's text. A message the coordinator
 * itself holds keeps that text, which names it.
 */
export function withUnsentLines(
  runs: ScopedDrawResult & { under: CoordinatorRows },
  view: Pick<ScopedView, 'unsent'>,
  selectedKey: string | null,
  ownKey: SessionKey,
): ScopedDrawResult {
  const isOwnUnsent = view.unsent.some(s => s.sessionKey === ownKey)
  const lines = isOwnUnsent ? [] : unsentBlocks(view, selectedKey, ownKey)
  if (lines.length === 0) return runs
  const { under } = runs
  const selected = isOnLine(lines, selectedKey) ? selectedKey : runs.selectedKey
  const unsentLines = besideLines(lines, runs.blocks, selected)

  return {
    ...runs,
    blocks: [...unsentLines, ...runs.blocks],
    selectedKey: selected,
    under: { ...under, unsentLines, ids: new Set([...under.ids, ...lines.map(b => b.id)]) },
  }
}
