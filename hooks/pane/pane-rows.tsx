import { desktopLines, desktopTextPt } from './desktop-metrics'
import { isStatusUnderActions } from '../../core/view/feedback'
import { paneState } from '../mod/mod-state'
import { paneAskTree } from './pane-ask-tree'
import type { AskEntry } from './pane-ask-tree'
import { paneDesktopCard } from './pane-desktop-card'
import { paneDesktopTree } from './pane-desktop-tree'
import { openRowStep } from './pane-open-step'
import { partSpace } from './pane-part-space'
import { newTitleTint } from './pane-title-tint'
import type { PaneHandlers, PaneRowsCtx, Row } from './pane-context'
import { fieldKey, openFields } from './pane-keys'
import { settledScrollKey } from './pane-selection'
import { rowClient, titleClient } from './pane-row-clients'
import { heldClients, isComingBack } from './held-clients'
import { DESKTOP_NO_SUBMIT, desktopFieldPt, fieldOverButtons } from './pane-field'
import {
  DESKTOP_CELL_PT,
  DESKTOP_LINE_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_PILL_PAD_CELLS,
  DESKTOP_SIDE_CELLS,
  desktopFieldRows,
  FRAME_INSET_PT,
  INLINE_TAB_ROWS,
  REST_COUNT_ROWS,
  SELECTED_GAP_PT,
  TERMINAL_SIDE_CELLS,
  terminalFieldColumns,
  terminalFieldRows,
  TREE_LINE_AT,
} from './pane-sizes'
import { isSteppedIn } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import { DOT, ROW_COPY } from '../../core/view/rows'
import { responseLeadCells } from '../../core/view/response'
import { lineCount, partedLines, SELECTION_BAR, statusAfterTitle, type TreePos, wrappedResult } from './terminal-text'
import { cellWidth } from '../../core/domain/text'
import { roundedFill } from './client-copy'

export function paneRows(
  ctx: PaneRowsCtx,
  { editDraft, sendTyped, pressTitle }: Pick<PaneHandlers, 'editDraft' | 'sendTyped' | 'pressTitle'>,
) {
  const {
    hasClient,
    elements,
    indexOf,
    at,
    collapsed,
    Box,
    space,
    Text,
    pal,
    Input,
    typing,
    drafts,
    look,
    release,
    now,
    ui,
    isAgeInSide,
    listColumns,
    isInline,
    areTabsFixed,
    e,
    blankLine,
    Button,
    settledLayout,
    shownTab,
    markColumns,
    gutterMark,
    toned,
    rowClientProps,
    feedbackLabel,
    pressedAge,
    resultText,
    feedbackColor,
    sideAge,
    openTitle,
    unselectedLine,
    branch,
    desktopHairline,
    rowActions,
    desktopRowTextPt,
    keyLines,
    fieldActions,
    fieldKeyRow,
    actionRows,
    keyedButton,
    answersFit,
    buttonLines,
    resultLines,
    keyRow,
    desktopFrame,
  } = ctx
  const newTitleColor = newTitleTint({ look, pal, now, ui, shownTab })
  const handleTint = (row: Row) =>
    newTitleColor(row.id, row.handleTone ? pal.mark[row.handleTone] : pal.muted) ??
    (row.isMarkDone ? feedbackLabel(row.id, row)?.done?.color : undefined)
  const { askTree, rowEntries, entryText } = paneAskTree({ Box, Text, pal, space }, { branch }, keyedButton, {
    answersFit,
    resultLines,
  })
  const { desktopTreeLine } = paneDesktopTree({ Box, desktopHairline, pal })
  const spaceBetween = partSpace(look, isInline)
  const desktopCard = paneDesktopCard({
    Box,
    Text,
    pal,
    space,
    partSpace: spaceBetween,
    entryText,
    desktopFrame,
    desktopTreeLine,
    gutterMark,
    sideAge,
    keyedButton,
  })
  /** Whether the row draws open: the cursor rests on it and it is not collapsed. */
  const isRowOpen = (id: string) => (indexOf.get(id) ?? -1) === at && !collapsed.has(id)
  const listRow = (row: Row, tree: TreePos) => {
    const index = indexOf.get(row.id) ?? -1
    const isCursor = index === at
    const isSelected = isRowOpen(row.id)
    /** The terminal marks the cursor on a collapsed row, which j and k reach. */
    const isCursorMarked = isCursor && look === 'terminal'
    // On desktop a Client takes a click on every cell of the row, where a Button takes one only on its label.
    if (!isSelected && hasClient) {
      const gutter = gutterMark(row)
      return (
        <Box key={`row-${row.id}`} flexDirection="row" overflow="hidden">
          {row.handle || gutter ? (
            <Box
              position="absolute"
              top={0}
              left={0}
              paddingLeft={(FRAME_INSET_PT - DESKTOP_CELL_PT) / DESKTOP_CELL_PT}
              paddingTop={space.rowPad}
            >
              {gutter ?? toned(row, handleTint(row)) ?? (
                <Text color={handleTint(row) ?? (row.handleTone ? pal.mark[row.handleTone] : undefined)}>
                  {row.handle}
                </Text>
              )}
            </Box>
          ) : null}
          <Box position="relative" width="100%">
            {rowClient(elements, `select-${row.id}`, rowClientProps(row, desktopRowTextPt, newTitleColor(row.id)))}
            {isComingBack(ui, row.id) ? heldClients(elements, desktopFrame, row.id) : null}
          </Box>
        </Box>
      )
    }
    const { keys, more, connector, ...branches } = isSelected
      ? rowActions(row)
      : { options: [], results: [], keys: [], more: [], answerRow: null, connector: null }
    const handleText =
      row.handle && !row.isHandleRunning ? (
        <Text color={handleTint(row) ?? pal.muted}>{row.handle}</Text>
      ) : (
        row.handle || ' '
      )
    const isTyping = Input !== null && !!row.typeHint && typing === row.id
    const textWidth = listColumns - 1 - markColumns.textAt
    const { step, room } = openRowStep(look, look === 'desktop' ? desktopRowTextPt : textWidth, connector)
    const submitLabel = look === 'desktop' ? ROW_COPY.send : 'send'
    /** On desktop the buttons and the field run under the row's side column, which holds only the age beside the title. */
    const keysRoom = look === 'desktop' ? room + DESKTOP_SIDE_CELLS * DESKTOP_CELL_PT : room
    const fieldPt = desktopFieldPt(keysRoom)
    const fieldColumns = terminalFieldColumns(release, room, e.props.bodyColumns)
    const fieldRowCount = (text: string) =>
      look === 'desktop'
        ? desktopFieldRows(text, fieldPt, (line, pt) => desktopLines(line, pt).length)
        : terminalFieldRows(text, submitLabel, { textColumns: room, boxColumns: fieldColumns }, lineCount)
    const fieldRowsNow = !isTyping ? 1 : fieldRowCount(drafts[row.id]?.text ?? openFields.get(row.id)?.seed ?? '')
    const field =
      Input && isTyping ? (
        <Input
          key={fieldKey(row.id)}
          placeholder={row.typeHint}
          {...(openFields.get(row.id)?.seed ? { value: openFields.get(row.id)?.seed } : {})}
          submitLabel={look === 'desktop' ? DESKTOP_NO_SUBMIT : submitLabel}
          autoFocus
          rows={fieldRowsNow}
          onInput={(value: string) => void editDraft(row.id, value)}
          onSubmit={(value: string, submit) => sendTyped(row.id, value, submit.surface)}
        />
      ) : null
    const f = feedbackLabel(row.id, row)
    const isStatusUnder = f !== null && isStatusUnderActions(f.feedback, isSelected)
    const titleAfter = (isStatusUnder ? null : pressedAge(row)) ?? (isAgeInSide ? undefined : row.titleAfter)
    const fitsStatusLine = (text: string) => (look === 'desktop' ? desktopTextPt(text) : cellWidth(text)) <= room
    const noteLines = row.fold?.note ? partedLines(row.fold.note.split(DOT), fitsStatusLine) : []
    const status = [
      ...noteLines.map(text => ({ text, color: pal.muted })),
      ...(isTyping && paneState.fieldWithoutKeys === row.id ? [{ text: ROW_COPY.clickField, color: pal.muted }] : []),
    ]
    const statusLines = status.map(st => (
      <Text color={st.color} wrap="wrap">
        {st.text}
      </Text>
    ))
    const actionsPart = isTyping ? 'field' : 'buttons'
    const openField =
      isTyping && field
        ? fieldOverButtons({ look, Box }, `field-${row.id}`, field, fieldKeyRow(row.id, fieldActions(row)), {
            desktopPt: fieldPt,
            textColumns: room,
            fieldColumns,
          })
        : null
    const hasConnector = connector !== null
    /** What the connector passes and leads to under the answers: the status, then the field or each line of buttons. */
    const underAnswers = (): AskEntry[] => [
      ...(status.length > 0
        ? [
            {
              key: 'status',
              part: 'status' as const,
              pos: 'pass' as const,
              rest: '',
              drawn: <Box flexDirection="column">{statusLines}</Box>,
              isTextLine: true,
            },
          ]
        : []),
      ...(openField
        ? [{ key: 'actions', part: 'field' as const, pos: 'mid' as const, rest: '', drawn: openField }]
        : buttonLines(keys, more, keysRoom).map((line, n) => ({
            key: n === 0 ? 'actions' : `actions-${n}`,
            part: 'buttons' as const,
            pos: 'mid' as const,
            rest: '',
            drawn: keyRow(row.id, line.keys, line.more, keysRoom, n),
            isTextLine: line.keys.length === 0,
          }))),
    ]
    const entries =
      row.view && isSelected
        ? rowEntries(row.view, { ...branches, connector }, hasConnector ? underAnswers() : [], room)
        : []
    const isDesktopTree = look === 'desktop' && hasConnector

    const titleStatus = f && !f.isAfterTitle && !isStatusUnder ? { text: f.text, color: feedbackColor(f) } : null
    const titleEnd: RowPart = titleStatus ? 'titleStatus' : 'title'
    const titleStatusBlock = titleStatus ? (
      <Box key="title-status" marginTop={spaceBetween('title', 'titleStatus')}>
        <Text color={titleStatus.color} wrap="wrap">
          {titleStatus.text}
        </Text>
      </Box>
    ) : null

    const titleWidth = textWidth - TERMINAL_SIDE_CELLS
    const fitsTitleLine = (text: string) =>
      look === 'desktop' ? desktopTextPt(text) <= desktopRowTextPt : cellWidth(text) <= titleWidth
    const after = titleAfter ? statusAfterTitle(titleAfter, row.title, fitsTitleLine) : null
    // Claude Code's terminal starts a new line at a line feed inside wrapped text.
    const shownAfter = after ? `${after.isUnder ? '\n' : ''}${after.text}` : ''
    const titleLines = after?.isUnder
      ? lineCount(row.title, titleWidth) +
        after.text.split('\n').reduce((n, l) => n + wrappedResult(l, titleWidth).length, 0)
      : lineCount(`${row.title}${shownAfter}`, titleWidth)
    const bodyLines =
      isSelected && isInline && look === 'terminal' && row.clippedBody
        ? e.props.scroll.bodyRows -
          (areTabsFixed ? INLINE_TAB_ROWS + REST_COUNT_ROWS : 0) -
          2 * space.rowPad -
          titleLines -
          (titleStatus ? lineCount(titleStatus.text, textWidth) : 0) -
          status.length -
          keyLines(keys, more, room) -
          (isStatusUnder ? wrappedResult(f.text, room).length : 0)
        : null
    const body =
      bodyLines !== null && row.clippedBody && row.body
        ? row.clippedBody(bodyLines, textWidth)
        : row.bodyAt
          ? row.bodyAt(look === 'desktop' ? fitsTitleLine : s => cellWidth(s) <= textWidth)
          : (row.body ?? null)
    const bodyEnd: RowPart = body ? (row.bodyEnd ?? 'prText') : titleEnd
    const treeEnd = entries.at(-1)?.part ?? bodyEnd
    const descriptionsBlock = row.view
      ? askTree(
          row.view.id,
          isDesktopTree ? entries.filter(en => !isSteppedIn(en.part, connector)) : entries,
          { top: bodyEnd, step, width: room, connector },
          spaceBetween,
        )
      : null
    const bodyBlock = body ? (
      <Box marginTop={spaceBetween(titleEnd, row.bodyEnd ? 'detail' : 'prText')}>{body}</Box>
    ) : null
    const statusBlock =
      status.length > 0 && !hasConnector ? (
        <Box key="status" flexDirection="column" marginTop={spaceBetween(treeEnd, 'status')}>
          {statusLines}
        </Box>
      ) : null
    const resultBlock = isStatusUnder ? (
      <Box key="result" marginLeft={step} marginTop={spaceBetween(actionsPart, 'result')}>
        {resultText(f.text, feedbackColor(f))}
      </Box>
    ) : null
    const keysBlock = hasConnector ? (
      resultBlock
    ) : (
      <Box
        key="actions"
        flexDirection="column"
        marginTop={spaceBetween(status.length > 0 ? 'status' : treeEnd, actionsPart)}
      >
        {openField ?? actionRows(row.id, keys, more, keysRoom)}
        {resultBlock}
      </Box>
    )
    // The `view-` Box is what select() scrolls into view. Drawn on the selected row alone, so the key exists only
    // once that row has redrawn expanded.
    const desktopAfter =
      f?.isAfterTitle && !isStatusUnder ? statusAfterTitle(`${DOT}${f.text}`, row.title, fitsTitleLine) : null
    const desktopTitle = hasClient ? (
      titleClient(elements, `collapse-${row.id}`, {
        title: row.title,
        titleColor: newTitleColor(row.id) ?? null,
        after: desktopAfter?.text ?? '',
        isAfterUnder: desktopAfter?.isUnder ?? false,
        afterLead: responseLeadCells(f?.text ?? ''),
        pad: DESKTOP_PILL_PAD_CELLS,
        fill: roundedFill(DESKTOP_PILL_PAD_CELLS),
        colors: {
          after: f?.done?.color ?? pal.muted,
          pressed: pal.pressedOnSelection ?? pal.raised,
          pressedText: pal.raisedText ?? null,
        },
      })
    ) : (
      <Box flexDirection="column">
        <Text wrap="wrap">
          <Text bold color={newTitleColor(row.id)}>
            {row.title}
          </Text>
          {desktopAfter && !desktopAfter.isUnder ? (
            <Text color={f?.done?.color ?? pal.muted}>{desktopAfter.text}</Text>
          ) : null}
        </Text>
        {desktopAfter?.isUnder ? (
          <Text wrap="wrap" color={f?.done?.color ?? pal.muted}>
            {desktopAfter.text}
          </Text>
        ) : null}
      </Box>
    )
    const selectedGapY = (2 * SELECTED_GAP_PT) / DESKTOP_LINE_PT
    if (isDesktopTree)
      return desktopCard({
        row,
        branches: entries.filter(en => isSteppedIn(en.part, connector)),
        text: [desktopTitle, titleStatusBlock, row.subtitle ?? null, bodyBlock, descriptionsBlock],
        textEnd: entries.findLast(en => !isSteppedIn(en.part, connector))?.part ?? bodyEnd,
        textRoom: desktopRowTextPt,
        result: resultBlock,
        gapY: selectedGapY,
      })
    if (look === 'desktop' && isSelected)
      return (
        <Box key={`row-${row.id}`} flexDirection="column">
          {desktopFrame({
            key: `frame-${row.id}`,
            markCells: DESKTOP_MARK_CELLS,
            mark: row.view
              ? gutterMark(row)
              : (toned(row, handleTint(row)) ??
                (row.handleTone ? (
                  <Text color={handleTint(row) ?? pal.mark[row.handleTone]}>{row.handle}</Text>
                ) : (
                  <Text>{row.handle}</Text>
                ))),
            side: <Text color={pal.selectionFaint ?? pal.faint}>{sideAge(row)}</Text>,
            fill: pal.selection,
            gapY: selectedGapY,
            children: [
              <Box key={`view-${row.id}`} position="absolute" top={0} bottom={0} left={0} width={1} />,
              desktopTitle,
              titleStatusBlock,
              row.subtitle ?? null,
              bodyBlock,
              descriptionsBlock,
              statusBlock,
            ],
            below: keysBlock,
          })}
        </Box>
      )

    return (
      <Box
        key={`row-${row.id}`}
        flexDirection="row"
        alignItems="flex-start"
        overflow="hidden"
        backgroundColor={isSelected || isCursorMarked ? pal.selection : undefined}
      >
        <Box width={markColumns.lead} flexShrink={0} />
        <Box
          width={markColumns.textAt - markColumns.lead}
          flexShrink={0}
          paddingLeft={markColumns.handleAt - markColumns.lead}
          paddingY={isSelected ? space.rowPad : 0}
        >
          {row.handleTone ? (
            <Text color={handleTint(row) ?? pal.mark[row.handleTone]}>{row.handle}</Text>
          ) : look === 'desktop' ? (
            (gutterMark(row) ?? <Text>{row.handle}</Text>)
          ) : isSelected ? (
            <Text>{handleText}</Text>
          ) : (
            <Button plain key={`select-${row.id}`} onPress={() => void pressTitle(row.id)}>
              {handleText}
            </Button>
          )}
        </Box>
        {isSelected ? (
          <Box flexDirection="column" flexShrink={1} flexGrow={1} paddingRight={1} paddingY={space.rowPad}>
            {openTitle(row, () => void pressTitle(row.id), textWidth - (isAgeInSide ? TERMINAL_SIDE_CELLS : 0), after, {
              titleColor: newTitleColor(row.id),
              done: isStatusUnder ? null : f?.done,
            })}
            {titleStatusBlock}
            {row.subtitle}
            {bodyBlock}
            {descriptionsBlock}
            {statusBlock}
            {keysBlock}
          </Box>
        ) : (
          <Box flexShrink={1} flexGrow={1} paddingRight={1}>
            {unselectedLine(row, () => void pressTitle(row.id), markColumns.textAt, {
              titleColor: newTitleColor(row.id),
              isCursorMarked,
            })}
          </Box>
        )}
        {isSelected ? branch(tree, blankLine, TREE_LINE_AT, pal.selectionLine ?? pal.line) : branch(tree, 0)}
        {isCursorMarked ? (
          <Box
            key={settledScrollKey(`view-${row.id}`, settledLayout)}
            position="absolute"
            top={0}
            bottom={0}
            left={0}
            width={1}
          />
        ) : null}
        {isSelected ? <Box key={`open-${row.id}`} position="absolute" top={0} bottom={0} left={0} width={1} /> : null}
        {/* What select() scrolls into view. Drawn on the selected row alone, so the key exists
          only once that row has redrawn expanded. */}
        {isSelected || isCursorMarked ? (
          <Box
            key={`view-${row.id}`}
            position="absolute"
            top={0}
            bottom={0}
            left={0}
            width={1}
            // Desktop draws a column of ▌ as broken dashes, so there the bar is the Box's own fill.
            {...(look === 'desktop' && !pal.selection ? { backgroundColor: pal.key } : {})}
          >
            {pal.selection || look === 'desktop' ? null : <Text color={pal.key}>{SELECTION_BAR}</Text>}
          </Box>
        ) : null}
      </Box>
    )
  }

  return { listRow, isRowOpen }
}

export type PaneRows = ReturnType<typeof paneRows>
