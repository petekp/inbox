import type { SessionKey } from '../../core/domain/session-tree'
import { unsentLines } from '../../core/view/scoped-nothing'
import type { ScopedView } from '../../core/view/scoped-view'
import { isKeyStop, type Block } from './blocks'
import type { CoordinatorRows } from './draw-coordinator'
import { mutedLine, workBlock } from './draw-projects'
import type { ScopedDrawResult } from './draw-scoped'

/** A line for each session that holds a message for the person's next one, which opens its page, then the count of the rest. */
export function unsentBlocks(
  view: Pick<ScopedView, 'unsent'>,
  selectedKey: string | null,
  ownKey?: SessionKey,
): Block[] {
  const { named, rest } = unsentLines(view, ownKey)
  const lines = named.map(({ sessionKey, text }) => {
    const id = `unsent ${sessionKey}`
    return workBlock({ id, text, opens: sessionKey, isLink: true, isWorking: false, isSelected: id === selectedKey })
  })

  return [...lines, ...(rest === null ? [] : [mutedLine('unsent rest', rest)])]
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
  const [askIds = [], ...otherIds] = under.rowIdsByTab
  const lineIds = lines.filter(isKeyStop).map(b => b.id)

  return {
    ...runs,
    blocks: [...lines, ...runs.blocks],
    selectedKey: isOnLine(lines, selectedKey) ? selectedKey : runs.selectedKey,
    under: {
      ...under,
      unsentLines: lines,
      ids: new Set([...under.ids, ...lineIds]),
      rowIdsByTab: [[...lineIds, ...askIds], ...otherIds],
    },
  }
}
