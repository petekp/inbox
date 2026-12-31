import { paneDesktopTree } from './pane-desktop-tree'
import type { Entry, PaneClient, PaneBase, PaneHandlers, PaneRowsCtx, Row } from './pane-context'
import { paneRowKeys } from './pane-row-keys'
import { childPos, paneRowLines } from './pane-row-lines'
import { paneRows } from './pane-rows'
import {
  DESKTOP_ARM_GAP,
  DESKTOP_CELL_PT,
  DESKTOP_LINE_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_ROW_PAD,
  DESKTOP_TREE_AT,
  FRAME_INSET_PT,
  ROW_COLUMNS,
  SELECTED_GAP_PT,
  TREE_LINE_AT,
} from './pane-sizes'
import type { TreePos } from './terminal-text'

/** How far a nested row steps in, in cells, so its mark sits under its parent's text. */
const NESTED_STEP = {
  terminal: ROW_COLUMNS.tree.textAt - ROW_COLUMNS.tree.handleAt,
  desktop: FRAME_INSET_PT / DESKTOP_CELL_PT,
}

/** The Claude app adds 8 pt under a row with a button unless the row sets its own margin, which would cut the connector. */
export const NO_APP_MARGIN = { marginBottom: 0 }

/** Each entry of a list with the rows that hang under it. */
export function withNested(entries: Entry[]): { entry: Entry; nested: Row[] }[] {
  const blocks: { entry: Entry; nested: Row[] }[] = []
  for (const entry of entries) {
    const parent = blocks.at(-1)
    if ('row' in entry && entry.row.isNested && parent) parent.nested.push(entry.row)
    else blocks.push({ entry, nested: [] })
  }

  return blocks
}

/** Draws rows one step in under the row they belong to, each on a connector from it. */
export function paneNestedRows(
  ctx: PaneClient & PaneBase & PaneRowsCtx,
  handlers: Pick<
    PaneHandlers,
    'editDraft' | 'sendTyped' | 'pressTitle' | 'unlessGuarded' | 'sendDraft' | 'discardReply' | 'closeField'
  >,
) {
  const { look, isInline, pal, Box, Text, e, branch, desktopHairline } = ctx
  const step = NESTED_STEP[look]
  const narrower = { ...ctx, listColumns: ctx.listColumns - step }
  const { listRow, isRowOpen } = paneRows(
    { ...narrower, ...paneRowLines(narrower), ...paneRowKeys(narrower, handlers) },
    handlers,
  )
  const { desktopTreeLine } = paneDesktopTree({ Box, desktopHairline, pal })
  const treeAt = FRAME_INSET_PT / DESKTOP_CELL_PT - DESKTOP_MARK_CELLS + DESKTOP_TREE_AT
  /** The space under an open row's card, in half lines. */
  const cardGap = (2 * SELECTED_GAP_PT) / DESKTOP_LINE_PT
  const desktopTree = (row: Row, pos: TreePos, isUnderCard: boolean) =>
    desktopTreeLine(`nested-tree-${row.id}`, pos === 'last' ? 'last' : 'mid', {
      at: treeAt,
      arm: step + FRAME_INSET_PT / DESKTOP_CELL_PT - DESKTOP_MARK_CELLS - DESKTOP_ARM_GAP - treeAt,
      edge: isUnderCard ? cardGap : 0,
      edgeBelow: 0,
      seam: 0,
      armAt: 0.5 + DESKTOP_ROW_PAD + (isRowOpen(row.id) ? SELECTED_GAP_PT / DESKTOP_LINE_PT : 0),
    })
  /** The terminal's line above a nested row: the connectors that pass, and a rule between two nested rows. */
  const lineAbove = (row: Row, n: number, outer: TreePos) => (
    <Box key={`nested-gap-${row.id}`} flexDirection="row">
      <Box width={TREE_LINE_AT} flexShrink={0} />
      <Text color={pal.line}>{`${outer === 'last' ? ' ' : '│'}${' '.repeat(step - 1)}│`}</Text>
      {n === 0 ? null : (
        <Box marginLeft={step - 1}>
          <Text color={pal.divider}>
            {'─'.repeat(Math.max(0, e.props.bodyColumns - 2 - ROW_COLUMNS.tree.handleAt - step))}
          </Text>
        </Box>
      )}
    </Box>
  )

  /** The nested `rows` of the row `parentId`, which sits at `outer` on its list's connector. */
  return (rows: Row[], outer: TreePos, parentId: string): JSX.Element[] =>
    rows.flatMap((row, n) => {
      const pos = childPos(n, rows.length)

      return [
        ...(look === 'desktop' || isInline ? [] : [lineAbove(row, n, outer)]),
        <Box
          key={`nested-${row.id}`}
          flexDirection="row"
          {...(look === 'desktop' ? NO_APP_MARGIN : { overflow: 'hidden' })}
        >
          <Box width={step} flexShrink={0}>
            {look === 'desktop' ? desktopTree(row, pos, n === 0 && isRowOpen(parentId)) : null}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {listRow(row, pos)}
          </Box>
          {outer === 'last' ? null : branch('pass')}
        </Box>,
      ]
    })
}

export type PaneNestedRows = ReturnType<typeof paneNestedRows>
