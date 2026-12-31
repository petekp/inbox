import type { UiPressArgument } from 'claude-code'
import { DESKTOP_CHARS_PER_CELL, DESKTOP_CLIP_CHARS_PER_CELL, desktopTextPt } from './desktop-metrics'
import { mutedMarkSvg, RUNNING_SVG_CELLS, runningSvg, svgColorsOf, toneSvg } from './desktop-svg'
import { paneResultText } from './pane-result-text'
import { withoutPrSends } from '../../core/domain/kept-presses'
import { textMark } from '../../core/view/marks'
import { toneColors, type ToneName } from '../../core/view/tones'
import { WORKING } from './palettes'
import {
  feedbackOf,
  feedbackText,
  feedbackTone,
  type Feedback,
  hasAge,
  rowAgeAt,
  isAfterTitle,
  markedFeedbackText,
  rowFeedbackText,
  statusPlaces,
} from '../../core/view/feedback'
import type { PaneBase, PaneClient, Row } from './pane-context'
import { doneResultTint } from './pane-title-tint'
import {
  DESKTOP_CELL_PT,
  DESKTOP_HAIR_CELLS,
  DESKTOP_HAIR_LINES,
  DESKTOP_LINE_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_ROW_PAD,
  DESKTOP_SIDE_CELLS,
  ROW_COLUMNS,
  TERMINAL_SIDE_CELLS,
  TREE_LINE_AT,
} from './pane-sizes'
import { responseLeadCells } from '../../core/view/response'
import type { RowProps } from './row-client'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import { DOT, type ResultMark, rowMark, rowResultMark, type RowView, shortAgo } from '../../core/view/rows'
import {
  clipToCells,
  collapsedRowLead,
  collapsedRowText,
  desktopSpanLines,
  LEADING_DOT,
  statusAfterTitle,
  type TreePos,
  treeText,
  wrapped,
  wrappedResult,
} from './terminal-text'
import { ago, cellWidth, clipLabel } from '../../core/domain/text'
import { resultGlyph, runningMark } from '../../core/view/timing'

/** A press result inside a longer line, and the color its tint gives it now. */
type TintedText = { text: string; color: string }

const noteLineOf = (r: RowView | undefined) => r?.noteLine ?? null

export const childPos = (n: number, count: number): TreePos => (n === count - 1 ? 'last' : 'mid')

export function paneRowLines({
  elements,
  lastActions,
  notes,
  rowError,
  turns,
  now,
  ui,
  look,
  isAgeDropped,
  pal,
  Box,
  Text,
  e,
  isInline,
  isAgeInSide,
  listColumns,
  Button,
}: Pick<PaneClient, 'elements'> &
  Pick<
    PaneBase,
    | 'lastActions'
    | 'notes'
    | 'rowError'
    | 'turns'
    | 'now'
    | 'ui'
    | 'look'
    | 'isAgeDropped'
    | 'pal'
    | 'Box'
    | 'Text'
    | 'e'
    | 'isInline'
    | 'isAgeInSide'
    | 'listColumns'
    | 'Button'
  >) {
  const doneTint = doneResultTint({ look, pal, now, ui })
  const savedStatus = (id: string, row?: Row) => {
    const last = row?.isNested ? withoutPrSends(lastActions[id]) : lastActions[id]

    return row?.view ? row.view.feedback : feedbackOf(id, last, notes[id], turns, now)
  }
  /** What a row says of its presses in one place: all of it, or `f`, the part `statusPlaces` gives that place. */
  const feedbackLabel = (id: string, row?: Row, f = savedStatus(id, row)) => {
    const error = rowError(id)
    if (error !== null) {
      const refused: Feedback = { is: 'notSent', reason: error, retry: null }
      return { text: error, age: '', isAfterTitle: false, tone: 'error' as const, done: null, feedback: refused }
    }
    if (!f) return null
    const mark = look === 'terminal' && row?.view ? rowResultMark(row.view) : null
    const lead = mark === null ? '' : `${resultGlyph(mark, now)} `
    const label = row?.view
      ? rowFeedbackText(row.view, look, f)!
      : hasAge(f)
        ? markedFeedbackText(f, row?.isMarkDone ?? false, look)
        : feedbackText(f, look)
    const text = `${lead}${label}`
    const tone = feedbackTone(f)
    const doneColor = doneTint(id, f)
    const done: TintedText | null = doneColor ? { text, color: doneColor } : null

    return hasAge(f)
      ? { text, age: ago(now - f.at), isAfterTitle: true, tone, done, feedback: f }
      : { text, age: '', isAfterTitle: isAfterTitle(f), tone, done, feedback: f }
  }
  /** What an open or closed row says at its title and under its buttons. A press error of the pane's own goes at the title. */
  const placedLabels = (row: Row, isOpen: boolean) => {
    const hasError = rowError(row.id) !== null
    const { atTitle, underActions } = statusPlaces(hasError ? null : savedStatus(row.id, row), isOpen)

    return {
      atTitle: hasError || atTitle ? feedbackLabel(row.id, row, atTitle) : null,
      underActions: underActions && feedbackLabel(row.id, row, underActions),
    }
  }
  /** A press's result line on the PRs tab: its text in its result color, then its age, faint. */
  const pressLine = (id: string) => {
    const f = feedbackLabel(id)

    return f && resultText(f.text, feedbackColor(f), f.age ? <Text color={pal.faint}>{`${DOT}${f.age}`}</Text> : null)
  }
  /** A press result's color: the error color, its tint while that lasts, or muted. */
  const feedbackColor = (f: NonNullable<ReturnType<typeof feedbackLabel>>) =>
    f.tone === 'error' ? pal.tone.error : (f.done?.color ?? pal.muted)
  const pressedAge = (f: ReturnType<typeof feedbackLabel>) =>
    f?.isAfterTitle ? `${DOT}${[f.text, isAgeDropped ? '' : f.age].filter(Boolean).join(' ')}` : null
  // The row clips, not this Box: once its row scrolled out of view,
  // Claude Code drew lines this Box clipped elsewhere in the pane (anthropics/claude-code#100030).
  // Desktop draws no tree: its lines differ in height, so stacked glyphs break into separate bars.
  const branch = (pos: TreePos, lead = 0, left = TREE_LINE_AT, color = pal.line, top = 0, key?: string) =>
    look === 'desktop' ? null : (
      <Box key={key} position="absolute" top={top} bottom={0} left={left} width={2}>
        <Text color={color}>{treeText(pos, lead)}</Text>
      </Box>
    )
  /** A 1 pt line on desktop, `across` the pane or `down` it: a rule in the divider color, unless given the tree line's. */
  const desktopHairline = (
    key: string,
    direction: 'across' | 'down',
    box: { marginTop?: number; marginBottom?: number; marginLeft?: number; width?: number } = {},
    color: string = pal.divider,
  ) => (
    <Box
      key={key}
      {...(direction === 'across' ? { height: DESKTOP_HAIR_LINES } : { width: DESKTOP_HAIR_CELLS })}
      backgroundColor={color}
      {...box}
    />
  )
  const markColumns = look === 'desktop' ? ROW_COLUMNS.desktop : ROW_COLUMNS.tree
  const markWidth = markColumns.textAt - markColumns.handleAt
  const treeRow = (
    pos: TreePos | null,
    marker: JSX.Element | null,
    content: JSX.Element,
    key?: string,
    depth = 0,
    lead = markColumns.handleAt + markWidth * depth,
    lineAt = TREE_LINE_AT + markWidth * depth,
  ) => (
    <Box key={key} flexDirection="row" alignItems="flex-start" overflow="hidden">
      <Box width={lead} flexShrink={0} />
      {marker ? (
        <Box width={markWidth} flexShrink={0}>
          {marker}
        </Box>
      ) : null}
      <Box flexDirection="column" flexShrink={1} flexGrow={1} paddingRight={1}>
        {content}
      </Box>
      {pos ? branch(pos, 0, lineAt) : null}
    </Box>
  )
  const rule = (inset: number) => (
    <Text color={pal.divider}>{'─'.repeat(Math.max(0, e.props.bodyColumns - inset))}</Text>
  )
  // Desktop draws text in a proportional font, where a run of ─ sized in cells overflows the
  // row and wraps into a second line, so there the rows sit flush and each pads itself.
  const divided = (rowEls: JSX.Element[], group: string, textAt: number = ROW_COLUMNS.tree.textAt) =>
    rowEls.flatMap((el, n) =>
      n === 0 || isInline || look === 'desktop'
        ? [el]
        : [
            <Box key={`divider-${group}-${n}`} flexDirection="row">
              <Box width={TREE_LINE_AT} flexShrink={0} />
              <Box width={textAt - TREE_LINE_AT} flexShrink={0}>
                <Text color={pal.line}>│</Text>
              </Box>
              {rule(textAt + 2)}
            </Box>,
            el,
          ],
    )
  const buttonFrame = look === 'desktop' ? 2 : 0
  const closedLine = (row: Row) => {
    const plain = row.line ?? { text: row.title, age: row.titleAfter }
    const f = placedLabels(row, false).atTitle
    if (f)
      return {
        ...plain,
        after: `${DOT}${[f.text, isAgeDropped ? '' : f.age].filter(Boolean).join(' ')}`,
        afterTone: f.tone === 'error' ? ('error' as const) : undefined,
        afterDone: f.done,
      }

    return {
      ...plain,
      after: [plain.after, isAgeDropped ? '' : plain.age].filter(Boolean).join('') || undefined,
      afterDone: null,
    }
  }
  /**
   * A line with its done press result in its tint. The line may glue its words with no-break spaces, so the result is
   * found with plain spaces.
   */
  const withDoneTint = (text: string, done: TintedText | null | undefined) => {
    const at = done ? text.replaceAll('\u00a0', ' ').indexOf(done.text) : -1
    if (!done || at < 0) return text

    return [
      text.slice(0, at),
      <Text key="done" color={done.color}>
        {text.slice(at, at + done.text.length)}
      </Text>,
      text.slice(at + done.text.length),
    ]
  }
  /**
   * A terminal row's title lines, the status and ask under them, and its age, as one Button that takes clicks over the
   * whole block: a terminal Button takes them only on cells it draws, so each line is filled with spaces to `width`.
   */
  const rowButton = (
    row: Row,
    b: {
      key: string
      width: number
      isOnSelection: boolean
      onPress: (press: UiPressArgument) => void
      title: string[]
      titleProps: { bold?: true; color?: string }
      before?: string | undefined
      /** The status beside a one-line title. */
      after: { text: string; cells: number } | null
      afterColor: string
      done: TintedText | null | undefined
      /** The status on lines of its own. */
      under: string[]
      holdsUp: string | null
    },
  ) => {
    const hover = { scope: `title-${row.id}`.slice(0, 64), inverse: true }
    const before = b.before ?? ''
    const beforeCells = cellWidth(before)
    const side = isAgeInSide ? TERMINAL_SIDE_CELLS : 0
    /** The spaces from `cells` to the row's right edge, with `end` at that edge when it fits. */
    const toEdge = (cells: number, end = '') => {
      const room = Math.max(0, b.width + side - cells)
      return (cellWidth(end) < room ? end : '').padStart(room)
    }
    const filled = (line: string, color: string | undefined) =>
      (cellWidth(line) <= b.width ? [line] : wrappedResult(line, b.width)).flatMap(l => [
        '\n',
        <Text color={color}>{l}</Text>,
        toEdge(cellWidth(l)),
      ])
    const age = side > 0 ? sideAge(row) : ''

    return (
      <Button plain key={b.key} label={b.title.join(' ')} hover={{ ...hover, inverse: false }} onPress={b.onPress}>
        {before ? <Text color={pal.muted}>{before}</Text> : null}
        {b.title.flatMap((line, n) => [
          n > 0 ? `\n${' '.repeat(beforeCells)}` : '',
          <Text key={`line-${n}`} {...b.titleProps} hover={hover}>
            {line}
          </Text>,
          n === 0 && b.after ? (
            <Text key="after" color={b.afterColor}>
              {withDoneTint(b.after.text, b.done)}
            </Text>
          ) : null,
          <Text key={`end-${n}`} color={b.isOnSelection ? (pal.selectionFaint ?? pal.faint) : pal.faint}>
            {toEdge(beforeCells + cellWidth(line) + (n === 0 ? (b.after?.cells ?? 0) : 0), n === 0 ? age : '')}
          </Text>,
        ])}
        {b.under.flatMap(line => filled(line, b.done?.color ?? b.afterColor))}
        {b.holdsUp ? filled(b.holdsUp, pal.muted) : null}
      </Button>
    )
  }
  const unselectedLine = (
    row: Row,
    onPress: (press: UiPressArgument) => void,
    inset: number,
    { titleColor, isCursorMarked }: { titleColor: string | undefined; isCursorMarked: boolean },
  ) => {
    const line = closedLine(row)
    const noteLine = noteLineOf(row.view)
    const afterColor = (line.afterTone && pal.tone[line.afterTone]) ?? pal.muted
    const side = isAgeInSide ? TERMINAL_SIDE_CELLS : 0
    if (look === 'terminal') {
      const lineCells = listColumns - 1 - inset - side
      const lead = collapsedRowLead(line.before ?? '', line.text, lineCells)
      const before = cellWidth(lead)
      const width = Math.max(1, lineCells - before)
      const { title, beside, under } = collapsedRowText(line.text, line.after, width)

      return rowButton(row, {
        key: `title-${row.id}`,
        width: before + width,
        isOnSelection: isCursorMarked,
        onPress,
        title,
        titleProps: titleColor ? { color: titleColor } : {},
        before: lead,
        after: beside ? { text: beside, cells: cellWidth(beside) } : null,
        afterColor,
        done: line.afterDone,
        under,
        holdsUp: noteLine ? `${' '.repeat(before)}${clipToCells(noteLine, width)}` : null,
      })
    }

    const before = line.before?.length ?? 0
    const columns = listColumns - 1 - inset - side
    const budget = Math.floor((columns - buttonFrame) * DESKTOP_CHARS_PER_CELL) - before
    const first = clipLabel(line.text.trim(), Math.max(12, budget - (line.after?.length ?? 0)))
    const afterRoom = budget - first.length
    const isAfterCut = line.after !== undefined && line.after.length > afterRoom
    const after = !isAfterCut ? line.after : afterRoom >= 2 ? clipLabel(line.after ?? '', afterRoom) : undefined

    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          {line.before ? (
            <Box flexShrink={0}>
              <Text color={pal.muted}>{line.before}</Text>
            </Box>
          ) : null}
          <Box flexShrink={0}>
            <Button plain key={`title-${row.id}`} label={first} onPress={onPress}>
              {titleColor ? <Text color={titleColor}>{first}</Text> : undefined}
            </Button>
          </Box>
          {after ? (
            <Text wrap="truncate-end" color={afterColor}>
              {withDoneTint(after, line.afterDone)}
            </Text>
          ) : null}
        </Box>
        {noteLine ? (
          <Box paddingLeft={before}>
            <Text color={pal.muted}>{clipLabel(noteLine, Math.max(12, columns - before))}</Text>
          </Box>
        ) : null}
      </Box>
    )
  }
  const ToneSvg = look === 'desktop' && 'Svg' in elements ? elements.Svg : null
  /** A desktop mark drawn as an Svg `cells` wide, or null outside desktop. */
  const svgCell = (source: string, alt: string, key?: string, cells = 1) =>
    ToneSvg ? (
      <Box key={key} width={cells} height={1} flexShrink={0}>
        <ToneSvg source={source} alt={alt} width={cells * DESKTOP_CELL_PT} height={DESKTOP_LINE_PT} />
      </Box>
    ) : null
  const toneCell = (svg: { source: string; cells: number }, alt: string) =>
    svgCell(svg.source, alt, undefined, svg.cells)
  /** An Asks or Finds row's result mark in the desktop mark column, or null when it has none. */
  const gutterMark = (row: Row) => {
    const mark = look === 'desktop' && row.view ? rowMark(row.view) : null
    if (mark?.tone && ToneSvg) return toneCell(toneSvg(mark.tone, mark.text), mark.text)
    const rest = mark?.tone ? pal.mark[mark.tone] : (feedbackLabel(row.id, row)?.done?.color ?? pal.muted)
    return mark ? markGlyph(mark, `gutter-${row.id}`, rest) : null
  }
  const { responseArrow, resultText } = paneResultText({ Box, Text }, svgCell)
  const runningDot = (id: string, glyph: string, color: string) =>
    svgCell(runningSvg(now, svgColorsOf(color)), glyph, `${id}-mark`, RUNNING_SVG_CELLS) ?? (
      <Text color={color}>{look === 'terminal' ? runningMark(now) : glyph}</Text>
    )
  const toned = (row: Row, tint?: string) => {
    if (look === 'desktop' && row.isHandleRunning) return runningDot(`handle-${row.id}`, row.handle, pal.muted)
    const isMutedHandle = !!row.handle && !row.handleTone && !row.isHandleRunning
    if (isMutedHandle) return markGlyph({ text: row.handle, isRunning: false }, `handle-${row.id}`, tint ?? pal.muted)
    if (ToneSvg === null || !row.handle || !row.handleTone) return null
    return toneCell(toneSvg(row.handleTone, row.handle, tint), row.handle)
  }
  const sideAge = (row: Row) => {
    const at = rowAgeAt(savedStatus(row.id, row), row.at)
    return at === undefined ? '' : shortAgo(now - at)
  }
  const rowClientProps = (row: Row, textColumnPt: number, titleColor?: string): RowProps => {
    const f = placedLabels(row, false).atTitle
    const before = row.line?.before ?? ''
    const text = (row.line?.text ?? row.title).trim()
    const status = f?.isAfterTitle ? f.text : (row.line?.after ?? '').replace(LEADING_DOT, '').trim()
    const [, ...titleSpans] = desktopSpanLines([{ text: before }, { text }], textColumnPt, COLLAPSED_TITLE_LINES, {
      isCutAtWord: true,
    })
    const after = status
      ? statusAfterTitle(`${DOT}${status}`, before + text, s => desktopTextPt(s) <= textColumnPt)
      : null

    return {
      markCells: DESKTOP_MARK_CELLS,
      sideCells: DESKTOP_SIDE_CELLS,
      before,
      title: titleSpans.map(s => s.text).join(''),
      titleColor: titleColor ?? null,
      after: after?.text ?? '',
      isAfterUnder: after?.isUnder ?? false,
      afterLead: responseLeadCells(status),
      note: noteLineOf(row.view) ?? '',
      side: sideAge(row),
      padY: DESKTOP_ROW_PAD,
      charsPerCell: DESKTOP_CLIP_CHARS_PER_CELL,
      fallbackColumns: e.props.bodyColumns - 2,
      colors: {
        muted: pal.muted,
        after: f ? feedbackColor(f) : pal.muted,
        afterHover: f ? feedbackColor(f) : pal.muted,
        side: pal.faint,
        hover: pal.raised,
        hoverText: pal.raisedText ?? null,
        pressed: pal.pressed ?? pal.raised,
      },
    }
  }
  /** An open terminal row's title, which folds the row. `after` follows it as `statusAfterTitle` places it. */
  const openTitle = (
    row: Row,
    onPress: () => void,
    width: number,
    after: { text: string; isUnder: boolean } | null,
    { titleColor, done }: { titleColor: string | undefined; done: TintedText | null | undefined },
  ) =>
    rowButton(row, {
      key: `collapse-${row.id}`,
      width: Math.max(1, width),
      isOnSelection: true,
      onPress,
      title: wrapped(row.title, Math.max(1, width)),
      titleProps: { bold: true, ...(titleColor ? { color: titleColor } : {}) },
      after: after && !after.isUnder ? { text: after.text, cells: cellWidth(after.text) } : null,
      afterColor: pal.muted,
      done,
      under: after?.isUnder ? after.text.split('\n') : [],
      holdsUp: null,
    })
  const markGlyph = (mark: ResultMark, key: string, color: string, tone?: ToneName) => {
    if (mark.isRunning) return runningDot(key, mark.text, color)
    // An Svg cannot read a theme key, so one takes its tone's colors, else the muted mark's, or the working mark's for the text key.
    const isThemeTone = tone !== undefined && !color.startsWith('#') && color !== WORKING
    const { light, dark } = isThemeTone ? toneColors(tone) : svgColorsOf(color)
    const drawn = ToneSvg ? mutedMarkSvg(mark.text, light, dark) : null
    if (drawn) return svgCell(drawn.source, mark.text, `${key}-mark`, drawn.cells)
    return <Text color={color}>{textMark(mark.text) || ' '}</Text>
  }

  return {
    feedbackLabel,
    placedLabels,
    pressLine,
    resultText,
    responseArrow,
    pressedAge,
    branch,
    desktopHairline,
    markColumns,
    markWidth,
    treeRow,
    divided,
    withDoneTint,
    feedbackColor,
    unselectedLine,
    ToneSvg,
    svgCell,
    runningDot,
    gutterMark,
    toned,
    sideAge,
    rowClientProps,
    openTitle,
    markGlyph,
  }
}

export type PaneRowLines = ReturnType<typeof paneRowLines>
