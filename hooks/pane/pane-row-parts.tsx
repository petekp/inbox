import { RESULT_MARK_CELLS } from './desktop-svg'
import { closedMarkTint, newTitleTint } from './pane-title-tint'
import { foldGlyph } from '../../core/view/fold-chevron'
import { PANE_PAD_PER_CLIENT_PAD } from './client-copy'
import { foldClient } from './pane-row-clients'
import { TAB_COUNT_GAP } from './tabs-client'
import { heldClients } from './held-clients'
import { CENTERED_MARK_LEFT_PT, LIST_MARGIN_PT } from '../../core/view/layout'
import type { Entry, PaneHandlers, PaneRowPartsCtx } from './pane-context'
import { settledScrollKey } from './pane-selection'
import {
  DESKTOP_CELL_PT,
  DESKTOP_HAIR_LINES,
  DESKTOP_MARK_CELLS,
  DESKTOP_SECTION_SPACE,
  desktopPad,
  TERMINAL_SECTION_GAP,
  TERMINAL_SIDE_CELLS,
  FRAME_INSET_PT,
  ROW_COLUMNS,
  TREE_LINE_AT,
} from './pane-sizes'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import {
  DOT,
  type ResultMark,
  rowTitle,
  type RowView,
  settledLabel,
  settledMark,
  type SettledState,
} from '../../core/view/rows'
import {
  SETTLED_BUTTON_CELLS,
  desktopSettledLine,
  glued,
  terminalSettledCells,
  terminalSettledLabel,
  terminalSettledTitle,
  type TreePos,
} from './terminal-text'
import { paneUndo } from './pane-undo'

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
    responseArrow,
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
  /** A result mark and the space after it, before its label. A blank mark keeps its place, so the label stays put. */
  const resultLead = (mark: ResultMark, key: string, color: string) => (
    <Box key={`${key}-lead`} width={RESULT_MARK_CELLS} flexShrink={0}>
      {markGlyph(mark, key, color)}
    </Box>
  )
  const resultLine = (mark: ResultMark | null, key: string, markColor: string, label: JSX.Element) =>
    mark ? (
      <Box flexDirection="row" flexShrink={1}>
        {resultLead(mark, key, markColor)}
        {label}
      </Box>
    ) : (
      label
    )
  /** The terminal's fold control: `label`, a space and the chevron, one Button. */
  const foldButton = (key: string, label: string, isUnfolded: boolean, toggle: () => void, isMuted = true) => (
    <Button
      plain
      dimColor={isMuted}
      key={`fold-${key}`}
      label={`${label}\u00a0${foldGlyph(isUnfolded)}`}
      onPress={toggle}
    >
      {`${label}\u00a0${foldGlyph(isUnfolded)}`}
    </Button>
  )
  // On desktop a Client takes a click on every cell of the line, where a Button takes one only on its label.
  /**
   * A fold's line: `label`, then the chevron. Desktop posts its click under `fold-` and `key`, and pads the line by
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
      tellsPointer = false,
    }: { textAt?: number; isMuted?: boolean; tellsPointer?: boolean } = {},
  ) =>
    hasClient ? (
      <Box key={`fold-row-${key}`} position="relative" width="100%">
        {foldClient(elements, `fold-${key}`, {
          textAt,
          label,
          isUnfolded,
          chevron: foldGlyph(isUnfolded),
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
        <Box flexDirection="row">{foldButton(key, label, isUnfolded, toggle, isMuted)}</Box>,
        `fold-row-${key}`,
        0,
        ROW_COLUMNS.tree.textAt,
      )
    )
  const { undoButton, undoPlace } = paneUndo(ctx, { runPress })
  /**
   * A terminal settled row: its title in the color it had while open, then its result line, which its button ends at the
   * row's right edge. The button's cells stay empty once it ends.
   */
  const settledContent = (
    id: string,
    title: (JSX.Element | string)[] | string,
    state: SettledState,
    undo: RowPress | PrPress | null,
    { textCells, markColor = pal.muted }: { textCells: number; markColor?: string | undefined },
  ) => {
    const { at, undoLabel, offersUndo } = state
    const mark = settledMark(state)
    const line = terminalSettledLabel(settledLabel(state), textCells, {
      hasMark: mark !== null,
      hasButton: offersUndo,
    })

    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">{title}</Text>
        <Box position="relative" flexDirection={line.isButtonUnder ? 'column' : 'row'} width={textCells}>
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
          {resultLine(
            mark,
            `settled-${id}`,
            markColor,
            <Text wrap="truncate-end" color={pal.muted}>
              {line.lines.join('\n')}
            </Text>,
          )}
          {line.isButtonUnder ? null : <Box flexGrow={1} />}
          {offersUndo ? (
            <Box
              key={`undo-place-${id}`}
              marginLeft={line.isButtonUnder && mark ? RESULT_MARK_CELLS : 0}
              width={SETTLED_BUTTON_CELLS}
              height={1}
              flexShrink={0}
              justifyContent={line.isButtonUnder ? 'flex-start' : 'flex-end'}
            >
              {undo ? undoButton(undo, undoLabel, at) : null}
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  }
  /**
   * A desktop settled row: its title in the color it had while open, then its result, with the button at the right end of
   * the line the result is on, or under it where the row is too narrow for both.
   */
  const desktopSettled = (
    { id, title, state, undo }: { id: string; title: string; state: SettledState; undo: RowPress | PrPress | null },
    { key, padY, markColor = pal.muted }: { key: string; padY: number; markColor?: string | undefined },
    drawTitle: (shown: string) => (JSX.Element | string)[] | string = shown => shown,
  ) => {
    const line = desktopSettledLine(title, state, listColumns)
    const place = undoPlace(id, undo, state)
    const words = <Text color={pal.muted}>{line.result}</Text>
    const result = line.isResponse ? (
      <Box flexDirection="row">
        {responseArrow(pal.muted)}
        {words}
      </Box>
    ) : (
      words
    )
    const frame = {
      key,
      markCells: DESKTOP_MARK_CELLS,
      mark: markGlyph(settledMark(state), `settled-${id}`, markColor),
      padY,
    }
    if (!line.isResultUnder)
      return desktopFrame({
        ...frame,
        side: place,
        isSideCentered: true,
        children: line.isResponse ? (
          <Box flexDirection="row">
            <Text>
              {drawTitle(line.title)}
              <Text color={pal.muted}>{glued(DOT)}</Text>
            </Text>
            {result}
          </Box>
        ) : (
          <Text wrap="wrap">
            {drawTitle(line.title)}
            {result}
          </Text>
        ),
      })

    return desktopFrame({
      ...frame,
      hasSide: false,
      children: [
        <Text key="title" wrap="wrap">
          {drawTitle(line.title)}
        </Text>,
        <Box key="result" flexDirection="row" alignItems="center">
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            {result}
          </Box>
          {line.isButtonUnder ? null : place}
        </Box>,
        line.isButtonUnder && place ? (
          <Box key="button" flexDirection="row">
            {place}
          </Box>
        ) : null,
      ],
    })
  }
  const closedMarkColor = closedMarkTint({ look, pal, now, ui })
  const newTitleColor = newTitleTint({ look, pal, now, ui, shownTab })
  const settledRow = ({ settled: r, state }: Extract<Entry, { settled: RowView }>, pos: TreePos) => {
    const undo = r.actions.find(a => a.press.action === 'undo')?.press ?? null
    const markColor = closedMarkColor(r.id, state)
    const titleColor = newTitleColor(r.id)
    /** A row that settles while it is new keeps its tint, so its title does not change color as it folds. */
    const drawTitle = (shown: string) =>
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
            { id: r.id, title: r.title, state, undo },
            { key: `settled-frame-${r.id}`, padY: space.settledPad, markColor },
            drawTitle,
          )}
          {undo && hasClient ? heldClients(elements, desktopFrame, r.id) : null}
        </Box>
      )
    const textCells = terminalSettledCells(listColumns)

    return (
      <Box key={`settled-${r.id}`} flexDirection="column" paddingY={space.settledPad}>
        {treeRow(
          pos,
          <Text> </Text>,
          settledContent(
            r.id,
            drawTitle(terminalSettledTitle(rowTitle(r, look), textCells - TERMINAL_SIDE_CELLS)),
            state,
            undo,
            { textCells, markColor },
          ),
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
