import { desktopTextPt } from './desktop-metrics'
import { wasOpenAtClose } from '../mod/mod-ui'
import { closedMarkTint, newTitleTint } from './pane-title-tint'
import { foldGlyph } from '../../core/view/fold-chevron'
import { PANE_PAD_PER_CLIENT_PAD } from './client-copy'
import { foldText } from './fold-client'
import { foldClient } from './pane-row-clients'
import { TAB_COUNT_GAP } from './tabs-client'
import { heldClients } from './held-clients'
import { CENTERED_MARK_LEFT_PT, LINE_LEADING_PT, LIST_MARGIN_PT } from '../../core/view/layout'
import type { Entry, PaneHandlers, PaneRowPartsCtx } from './pane-context'
import { partSpace } from './pane-part-space'
import { settledScrollKey } from './pane-selection'
import {
  DESKTOP_CELL_PT,
  DESKTOP_HAIR_LINES,
  DESKTOP_MARK_CELLS,
  DESKTOP_SECTION_SPACE,
  DESKTOP_SIDE_CELLS,
  desktopPad,
  TERMINAL_SECTION_GAP,
  TERMINAL_SIDE_CELLS,
  FRAME_INSET_PT,
  ROW_COLUMNS,
  TREE_LINE_AT,
} from './pane-sizes'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import { rowFeedbackText } from '../../core/view/feedback'
import {
  DOT,
  rowTitle,
  type RowView,
  settledLabel,
  settledMark,
  type SettledState,
  treeRowMark,
} from '../../core/view/rows'
import { settledLabels } from '../../core/view/settled-state'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import { resultWordsCells, resultWordsPt } from '../../core/view/response'
import { resultGlyph } from '../../core/view/timing'
import { cellWidth } from '../../core/domain/text'
import {
  collapsedRowText,
  desktopSpanLines,
  resultRows,
  statusAfterTitle,
  terminalUndoText,
  type TreePos,
} from './terminal-text'
import { paneUndo } from './pane-undo'

/** Draws line `n` of a settled row's title. */
type DrawTitle = (shown: string, n: number) => (JSX.Element | string)[] | string

export function paneRowParts(ctx: PaneRowPartsCtx, { runPress }: Pick<PaneHandlers, 'runPress'>) {
  const {
    hasClient,
    elements,
    look,
    listColumns,
    Text,
    pal,
    Box,
    blankLine,
    isInline,
    space,
    now,
    ui,
    shownTab,
    Button,
    settledLayout,
    desktopFrame,
    treeRow,
    desktopHairline,
    markGlyph,
    resultText,
    isAgeInSide,
    desktopRowTextPt,
  } = ctx
  /**
   * A group's title. On desktop it starts where its rows' checkbox does, or under a PR at the text column. The terminal
   * starts it over its rows' tree. `aside` is muted text at the title's right end.
   */
  const groupTitle = (title: string, count: number, isUnderPr = false, aside?: string) => {
    const countGap = look === 'desktop' ? TAB_COUNT_GAP : ' '
    const titled = (
      <Text>
        <Text bold>{title}</Text>
        {count > 0 ? <Text color={pal.muted}>{`${countGap}${count}`}</Text> : null}
      </Text>
    )
    const words = aside ? (
      <Box flexDirection="row" flexGrow={1}>
        {titled}
        <Box flexGrow={1} />
        <Text color={pal.muted}>{aside}</Text>
      </Box>
    ) : (
      titled
    )

    return look === 'desktop' ? (
      desktopFrame({
        padY: 0,
        padBelow: desktopPad(LIST_MARGIN_PT),
        ...(isUnderPr
          ? { children: words }
          : {
              markCells: 0,
              children: <Box marginLeft={CENTERED_MARK_LEFT_PT / DESKTOP_CELL_PT - DESKTOP_MARK_CELLS}>{words}</Box>,
            }),
      })
    ) : (
      <Box paddingLeft={TREE_LINE_AT}>{words}</Box>
    )
  }
  const section = (children: JSX.Element | JSX.Element[], padTop: number = blankLine) =>
    look === 'desktop' ? (
      <Box flexDirection="column" paddingTop={padTop}>
        {children}
      </Box>
    ) : (
      <Box flexDirection="column">{children}</Box>
    )
  /**
   * Sections one under another. On desktop a hairline sits between each two, except above a section whose place in
   * `list` is in `unruled`, which keeps only the hairline's space. `trims[n]` is the space the edges around the gap
   * above section `n` draw already, which the gap leaves out: on desktop, as written, beyond a frame's border, and in
   * the terminal in blank lines. The terminal's gap is `TERMINAL_SECTION_GAP` blank lines.
   */
  const sections = (list: JSX.Element[], unruled: number[] = [], trims: number[] = []) => (
    <Box flexDirection="column" flexGrow={1}>
      {list.flatMap((el, n) => {
        if (n === 0) return [el]
        const trim = trims[n] ?? 0
        if (look !== 'desktop') return [<Box key={`gap-${n}`} height={TERMINAL_SECTION_GAP - trim} />, el]
        const box = {
          marginTop: DESKTOP_SECTION_SPACE - trim,
          marginBottom: DESKTOP_SECTION_SPACE - blankLine,
          marginLeft: FRAME_INSET_PT / DESKTOP_CELL_PT + DESKTOP_MARK_CELLS,
        }

        return [
          unruled.includes(n) ? (
            <Box key={`rule-${n}`} height={DESKTOP_HAIR_LINES} {...box} />
          ) : (
            desktopHairline(`rule-${n}`, 'across', box)
          ),
          el,
        ]
      })}
    </Box>
  )
  const titleGap = (hasChildren = true) =>
    isInline || look === 'desktop'
      ? []
      : [
          <Box paddingLeft={TREE_LINE_AT}>
            <Text color={pal.line}>{hasChildren ? '│' : ' '}</Text>
          </Box>,
        ]
  /** The terminal's fold control: `label`, a space and the chevron unless `hasChevron` is false, one Button. */
  const foldButton = (
    key: string,
    label: string,
    isUnfolded: boolean,
    toggle: () => void,
    { isMuted = true, hasChevron = true }: { isMuted?: boolean; hasChevron?: boolean } = {},
  ) => {
    const text = foldText(label, hasChevron ? foldGlyph(isUnfolded) : null)

    return (
      <Button plain dimColor={isMuted} key={`fold-${key}`} label={text} onPress={toggle}>
        {text}
      </Button>
    )
  }
  // On desktop a Client takes a click on every cell of the line, where a Button takes one only on its label.
  /**
   * A fold's line: `label`, then the chevron unless `hasChevron` is false. Desktop posts its click under `fold-` and `key`, and pads the line by
   * `pad`, as written on a pane Box. There `textAt` is the label's column, by default a row's text column. The label is muted
   * unless `isMuted` is false.
   */
  const foldRow = (
    key: string,
    label: string,
    isUnfolded: boolean,
    toggle: () => void,
    pad: { padY: number; padBelow: number },
    {
      textAt = DESKTOP_MARK_CELLS + 1,
      isMuted = true,
      hasChevron = true,
      tellsPointer = false,
    }: { textAt?: number; isMuted?: boolean; hasChevron?: boolean; tellsPointer?: boolean } = {},
  ) =>
    hasClient ? (
      <Box key={`fold-row-${key}`} position="relative" width="100%">
        {foldClient(elements, `fold-${key}`, {
          textAt,
          label,
          isUnfolded,
          chevron: hasChevron ? foldGlyph(isUnfolded) : null,
          padY: pad.padY / PANE_PAD_PER_CLIENT_PAD,
          padBelow: pad.padBelow / PANE_PAD_PER_CLIENT_PAD,
          tellsPointer,
          colors: {
            rest: isInline ? null : (pal.card ?? null),
            text: isMuted ? pal.age : null,
            hoverText: 'text',
            pressed: pal.pressed ?? null,
          },
        })}
      </Box>
    ) : (
      treeRow(
        null,
        null,
        <Box flexDirection="row">{foldButton(key, label, isUnfolded, toggle, { isMuted, hasChevron })}</Box>,
        { key: `fold-row-${key}`, lead: ROW_COLUMNS.tree.textAt },
      )
    )
  const { undoButton, undoSpace } = paneUndo(ctx, { runPress })
  /** What the button's line of a settled row holds: the button, or its space, or null for no line. */
  const undoLine = (undo: RowPress | PrPress | null, state: SettledState) =>
    undo ? undoButton(undo, state.undoLabel, state.at) : state.keepsUndoSpace ? undoSpace : null
  const spaceBetween = partSpace(look, isInline)
  /**
   * A terminal settled row, with the title and result its closed row draws. The button stands on its own line under
   * them, where the words of a result under the title start, and its line goes with it. `error`, why an open from the
   * row failed, goes under the button, so the button stays still when it comes. `mark` is the result mark of a settled
   * PR, which has no mark column, with the space after it.
   */
  const settledContent = (
    {
      title,
      state,
      undo,
      error = null,
    }: { title: string; state: SettledState; undo: RowPress | PrPress | null; error?: string | null },
    { width, mark = '' }: { width: number; mark?: string },
    drawTitle: DrawTitle = shown => shown,
  ) => {
    const label = settledLabel(state)
    const forms = settledLabels(state).map(form => `${DOT}${mark}${form}`)
    const text = collapsedRowText(title, `${DOT}${mark}${label}`, width, forms)
    const wordsAt = text.beside ? 0 : resultWordsCells(label, cellWidth(mark))
    const under = text.under.flatMap((line, n) =>
      resultRows(n === 0 ? line : `${' '.repeat(wordsAt)}${line}`, width, wordsAt),
    )
    const buttonAt = Math.max(0, Math.min(wordsAt, width - cellWidth(terminalUndoText(state.undoLabel))))
    const button = undoLine(undo, state)

    return (
      <Box position="relative" flexDirection="column">
        {undo ? (
          <Box
            key={settledScrollKey(`undo-${pressRowId(undo)}`, settledLayout)}
            position="absolute"
            top={0}
            bottom={0}
            left={0}
            width={1}
          />
        ) : null}
        {text.title.map((line, n) => (
          <Text key={`title-${n}`} wrap="truncate-end">
            {drawTitle(line, n)}
            {n === 0 && text.beside ? <Text color={pal.muted}>{text.beside}</Text> : null}
          </Text>
        ))}
        {under.map((line, n) => (
          <Text key={`result-${n}`} wrap="truncate-end" color={pal.muted}>
            {line}
          </Text>
        ))}
        {button ? (
          <Box flexDirection="row" marginLeft={buttonAt}>
            {button}
          </Box>
        ) : null}
        {error
          ? resultRows(error, width).map((line, n) => (
              <Text key={`error-${n}`} wrap="truncate-end" color={pal.tone.error}>
                {line}
              </Text>
            ))
          : null}
      </Box>
    )
  }
  /** `settledContent` on desktop, where the button has space above it and under it. */
  const desktopSettled = (
    {
      id,
      title,
      state,
      undo,
      error = null,
    }: { id: string; title: string; state: SettledState; undo: RowPress | PrPress | null; error?: string | null },
    {
      key,
      padY,
      hasSide = true,
      markColor = pal.muted,
    }: { key: string; padY: number; hasSide?: boolean; markColor?: string | undefined },
    drawTitle: DrawTitle = shown => shown,
  ) => {
    const textPt = desktopRowTextPt + (hasSide ? 0 : DESKTOP_SIDE_CELLS * DESKTOP_CELL_PT)
    const fits = (text: string) => desktopTextPt(text) <= textPt
    const shownTitle = desktopSpanLines([{ text: title }], textPt, COLLAPSED_TITLE_LINES, {
      isCutAtWord: true,
    })
      .map(span => span.text)
      .join('')
    const label = settledLabel(state)
    const forms = settledLabels(state).map(form => `${DOT}${form}`)
    const after = statusAfterTitle(`${DOT}${label}`, title, fits, forms)
    const wordsAt = after.isUnder ? resultWordsPt(label) : 0
    const button = undoLine(undo, state)

    return desktopFrame({
      key,
      markCells: DESKTOP_MARK_CELLS,
      mark: markGlyph(settledMark(state), `settled-${id}`, markColor),
      padY,
      hasSide,
      children: [
        after.isUnder ? (
          <Text key="title" wrap="wrap">
            {drawTitle(shownTitle, 0)}
          </Text>
        ) : (
          <Box key="title" flexDirection="row">
            <Text>
              {drawTitle(shownTitle, 0)}
              <Text color={pal.muted}>{after.text.slice(0, DOT.length)}</Text>
            </Text>
            {resultText(after.text.slice(DOT.length), pal.muted)}
          </Box>
        ),
        after.isUnder ? <Box key="result">{resultText(after.text, pal.muted)}</Box> : null,
        button ? (
          <Box
            key="button"
            flexDirection="row"
            marginTop={spaceBetween('titleStatus', 'undo')}
            paddingBottom={desktopPad(LINE_LEADING_PT)}
          >
            <Box key="before-button" width={wordsAt / DESKTOP_CELL_PT} flexShrink={0} />
            {button}
          </Box>
        ) : null,
        error ? <Box key="error">{resultText(error, pal.tone.error)}</Box> : null,
      ],
    })
  }
  const closedMarkColor = closedMarkTint({ look, pal, now, ui })
  const newTitleColor = newTitleTint({ look, pal, now, ui, shownTab })
  const settledRow = ({ settled: r, state }: Extract<Entry, { settled: RowView }>, pos: TreePos) => {
    const undo = r.actions.find(a => a.press.action === 'undo')?.press ?? null
    const error = rowFeedbackText(r, look)
    const markColor = closedMarkColor(r.id, state)
    const titleColor = newTitleColor(r.id)
    /** A row that settles while it is new keeps its tint, so its title does not change color as it folds. */
    const drawTitle: DrawTitle = shown =>
      titleColor
        ? [
            <Text key="title" color={titleColor}>
              {shown}
            </Text>,
          ]
        : shown
    if (look === 'desktop')
      return (
        <Box key={`settled-${r.id}`} flexDirection="column">
          {desktopSettled(
            { id: r.id, title: r.title, state, undo, error },
            { key: `settled-frame-${r.id}`, padY: space.rowPad, markColor },
            drawTitle,
          )}
          {undo && hasClient ? heldClients(elements, desktopFrame, r.id) : null}
        </Box>
      )
    const width = listColumns - 1 - ROW_COLUMNS.tree.textAt - (isAgeInSide ? TERMINAL_SIDE_CELLS : 0)
    const mark = treeRowMark(r)
    /** An open row draws this blank line above its title, so a row that closes while open keeps it. */
    const padTop = wasOpenAtClose(ui, r.id) ? space.rowPad : 0

    return (
      <Box key={`settled-${r.id}`} flexDirection="column">
        {treeRow(
          pos,
          <Text color={mark.tone ? pal.mark[mark.tone] : (markColor ?? pal.muted)}>{resultGlyph(mark, now)}</Text>,
          settledContent({ title: rowTitle(r, look), state, undo, error }, { width }, drawTitle),
          { padTop },
        )}
      </Box>
    )
  }

  return {
    groupTitle,
    section,
    sections,
    titleGap,
    foldButton,
    foldRow,
    desktopSettled,
    settledContent,
    settledRow,
  }
}

export type PaneRowParts = ReturnType<typeof paneRowParts>
