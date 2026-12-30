import { foldKey } from './fold-keys'
import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { DESKTOP_MARK_CELLS, desktopFrameEdge, type desktopPads } from './pane-sizes'
import {
  desktopFrameLines,
  desktopSpaceLines,
  desktopTextLines,
  exactly,
  inkLines,
  plus,
  stacked,
} from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { paneStatusPr } from './pane-status-pr'
import { foldGlyph } from '../../core/view/fold-chevron'
import { prParts } from '../../core/view/pr-line-parts'
import { statusKeyPlan } from '../../core/view/status-keys'
import { type StatusRow, WAS_PREFIX } from '../../core/view/status-page'
import { mergedLine, nameLevelOf, textLevelOf, WAS_LEVEL } from '../../core/view/status-page-parts'
import type { StepsFold } from '../../core/view/steps-other'
import { seenByLine } from '../../core/view/steps-rows'
import { askSpan, levelSpan, SELECTION_BAR } from './terminal-text'

type Pad = ReturnType<typeof desktopPads>
/** What a row's mark draws from. A finding link's mark has a tone of its own. */
type Marked = {
  id: string
  mark: string
  tone: Extract<StatusRow, { kind: 'subject' | 'link' }>['tone']
  isRunning: boolean
}

/** The rows of the Status page's list, in the terminal and desktop looks. */
export function paneStatusRow(
  ctx: PaneStatusCtx,
  {
    keysRow,
    statusKeys,
    isUnfolded,
    toggleFold,
  }: {
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
    isUnfolded: (id: string) => boolean
    toggleFold: (id: string) => void
  },
) {
  const {
    look,
    Box,
    Text,
    pal,
    view,
    statusKeyRow,
    statusMarkAt,
    statusStep,
    statusNameLine,
    statusPageText,
    statusTextWidth,
    fitsStatusLine,
    statusTree,
    markWidth,
    markGlyph,
    desktopFrame,
    foldRow,
    foldButton,
  } = ctx
  const seen = seenByLine(view.steps)
  const isRowSelected = (id: string) => look === 'terminal' && id === statusKeyRow?.id
  /** One line of the Status tab's list: a mark and its text, `depth` steps in. Each step sits under the text of the row it hangs from. */
  const statusRowLine = ({
    key,
    depth = 0,
    mark,
    content,
    tree = null,
    isSelected = false,
    padY,
    padBelow,
  }: {
    key: string
    depth?: number
    mark: JSX.Element | null
    content: Drawn[]
    tree?: JSX.Element | null
    /** The row whose keys work, which the terminal marks with the selection bar, as on a row tab. */
    isSelected?: boolean
    padY: number
    padBelow: number
  }): Drawn => {
    const children = content.map(p => p.el)
    const el =
      look === 'desktop' ? (
        desktopFrame({
          key,
          indent: DESKTOP_MARK_CELLS * (depth * 2),
          isMarkHung: false,
          padY,
          padBelow,
          hasSide: false,
          mark,
          tree,
          children,
        })
      ) : (
        <Box
          key={key}
          flexDirection="row"
          alignItems="flex-start"
          overflow="hidden"
          backgroundColor={isSelected ? pal.selection : undefined}
        >
          <Box width={statusMarkAt + statusStep * depth} flexShrink={0} />
          <Box width={markWidth} flexShrink={0}>
            {mark}
          </Box>
          <Box flexDirection="column" flexShrink={1} flexGrow={1}>
            {children}
          </Box>
          {tree}
          {isSelected ? (
            <Box position="absolute" top={0} bottom={0} left={0} width={1}>
              {pal.selection ? null : <Text color={pal.key}>{SELECTION_BAR}</Text>}
            </Box>
          ) : null}
        </Box>
      )

    const textLines = stacked(content).lines

    return { el, lines: look === 'desktop' ? plus(textLines, desktopFrameLines(padY, padBelow)) : textLines }
  }
  const statusMark = (r: Marked) =>
    markGlyph(
      { text: r.mark, isRunning: r.isRunning },
      r.id,
      r.tone ? pal.mark[r.tone] : pal.muted,
      r.tone ?? undefined,
    )
  /** The work line `id` shows, each with the line's first text, which desktop draws under its frame's border and padding. */
  const seenTops = (id: string, padY: number): NonNullable<Drawn['tops']> => {
    const firstLine = exactly(look === 'desktop' ? desktopSpaceLines(desktopFrameEdge(padY)) : 0)

    return (seen.get(id) ?? []).map(workId => [workId, firstLine])
  }
  const prFns = paneStatusPr(ctx, { statusRowLine, keysRow, statusKeys })
  /** Plain text that Claude Code or desktop wraps in a row's text column. */
  const plainText = (el: JSX.Element, text: string, depth: number): Drawn => ({
    el,
    lines: look === 'desktop' ? desktopTextLines(text, statusTextWidth(depth)) : inkLines(text, statusTextWidth(depth)),
  })
  const contentOf = (r: StatusRow): Drawn[] => {
    const { depth } = r
    const key = `status-${r.id}`
    const mutedLine = (part: string, text: string) => statusPageText(`${key}-${part}`, [{ text, isMuted: true }], depth)
    if (r.kind === 'subject') {
      const { number, lines } = prParts(r.text, r.prs ?? [])
      const name = levelSpan(r.name, nameLevelOf(r, 'plain'))

      return [
        prFns.numbered(`${key}-head`, number, statusTextWidth(depth), width =>
          statusNameLine(`${key}-name`, name, r.stall, depth, width),
        ),
        ...prFns.prPartLines(key, lines, depth, textLevelOf(r)),
        ...(r.merged ? [mutedLine('merged', mergedLine(r.merged, fitsStatusLine(depth)))] : []),
        ...(r.was ? [statusPageText(`${key}-was`, [levelSpan(`${WAS_PREFIX}${r.was}`, WAS_LEVEL)], depth)] : []),
      ]
    }
    if (r.kind === 'child')
      return [
        statusNameLine(`${key}-name`, levelSpan(r.name, nameLevelOf(r, 'muted')), null, depth),
        ...(r.text ? [statusPageText(`${key}-text`, [levelSpan(r.text, textLevelOf(r))], depth)] : []),
      ]
    const keys = () => keysRow(r.id, statusKeys({ id: r.id, keys: statusKeyPlan(r) }), statusTextWidth(depth))
    if (r.kind === 'ask')
      return [
        statusPageText(`${key}-text`, [askSpan(r)], depth),
        ...(r.from ? [mutedLine('from', r.from)] : []),
        ...keys(),
      ]
    if (r.kind === 'link')
      return [statusNameLine(`${key}-text`, levelSpan(r.text, 'muted', isRowSelected(r.id)), r.state, depth), ...keys()]
    const text = r.text ?? ''

    return [plainText(<Text color={pal.muted}>{text}</Text>, text, depth)]
  }
  const markOf = (r: StatusRow): JSX.Element | null => {
    if (r.kind === 'subject' || r.kind === 'child') return statusMark(r)
    if (r.kind !== 'ask' && r.kind !== 'link') return null

    return r.tone ? statusMark({ ...r, isRunning: false }) : null
  }
  const treeOf = (r: StatusRow, { padY, padBelow }: Pad): JSX.Element | null => {
    const key = `status-${r.id}-tree`
    if (r.kind === 'subject')
      return r.ask !== null || r.hasChildren ? statusTree(key, 'down', r.depth, padY, padBelow) : null

    return 'branch' in r && r.branch ? statusTree(key, r.branch, r.depth - 1, padY, padBelow) : null
  }
  /** A row that hangs under a step, or one of the page's parts. */
  const statusRow = (r: StatusRow, pad: Pad): Drawn => {
    const line = statusRowLine({
      key: `status-${r.id}`,
      depth: r.depth,
      mark: markOf(r),
      content: contentOf(r),
      tree: treeOf(r, pad),
      isSelected: isRowSelected(r.id) || (r.kind === 'subject' && prFns.hasSelectedPr(r.prs)),
      ...pad,
    })

    return { ...line, tops: seenTops(r.id, pad.padY) }
  }
  /** The line that counts a fold's rows, such as "3 done", which opens and shuts them. */
  const foldLine = ({ id, text }: Pick<StepsFold, 'id' | 'text'>, pad: Pad): Drawn => {
    const key = foldKey(id)
    const isOpen = isUnfolded(id)
    const toggle = () => toggleFold(id)
    const line = `${text} ${foldGlyph(isOpen)}`
    if (look === 'desktop')
      return {
        el: <Box key={`status-${id}`}>{foldRow(key, text, isOpen, toggle, pad)}</Box>,
        lines: plus(desktopTextLines(line, statusTextWidth(0)), desktopFrameLines(pad.padY, pad.padBelow)),
      }

    return statusRowLine({
      key: `status-${id}`,
      mark: null,
      content: [plainText(foldButton(key, text, isOpen, toggle), line, 0)],
      isSelected: isRowSelected(id),
      ...pad,
    })
  }

  return { statusRowLine, statusRow, statusMark, foldLine, seenTops, prFns }
}

export type StatusRowLine = ReturnType<typeof paneStatusRow>['statusRowLine']
