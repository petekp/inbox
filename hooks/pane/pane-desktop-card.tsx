import type { AskEntry } from './pane-ask-tree'
import type { PaneBase, Row } from './pane-context'
import type { paneDesktopTree } from './pane-desktop-tree'
import type { PaneRowFrame } from './pane-row-frame'
import type { PaneRowKeys } from './pane-row-keys'
import type { PaneRowLines } from './pane-row-lines'
import type { RowPart } from '../../core/view/row-parts'
import { OPEN_TRUNK_TOP_PT, openRowColumns } from '../../core/view/layout'
import {
  DESKTOP_ANSWER_BUTTON_PT,
  DESKTOP_ANSWER_LABEL_CELLS,
  DESKTOP_CELL_PT,
  DESKTOP_HAIR_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_ROW_PT,
  desktopPad,
} from './pane-sizes'

/** The arm of a branch that leads to a line of text meets that line's middle. */
const TEXT_ARM_AT = 0.5
/** An answer's arm meets its button's middle, which sits lower than a line of text's middle. */
const ANSWER_ARM_AT = (DESKTOP_ANSWER_BUTTON_PT - DESKTOP_HAIR_PT) / 2 / DESKTOP_ROW_PT

/** An answer with its note or reason under it, or another line on the trunk. One frame and one piece of the trunk hold them. */
type AnswerGroup = { answer: AskEntry; notes: AskEntry[] }

function answerGroups(answers: AskEntry[]): AnswerGroup[] {
  const groups: AnswerGroup[] = []
  for (const en of answers) {
    const last = groups.at(-1)
    if (last && en.noteOf !== undefined) last.notes.push(en)
    else groups.push({ answer: en, notes: [] })
  }

  return groups
}

const groupEnd = (g: AnswerGroup): RowPart => (g.notes.at(-1) ?? g.answer).part

/**
 * A selected row's card on desktop when it has a connector: its title and the text under it, then its answers or results
 * and its other buttons on a trunk. The card's border, fill and top and bottom padding sit on one Box around the frames, so the app rounds the
 * whole card once. The app rounds each filled Box, so the frames inside draw no fill or border.
 */
export function paneDesktopCard({
  Box,
  Text,
  pal,
  space,
  desktopFrame,
  desktopTreeLine,
  gutterMark,
  sideAge,
  keyedButton,
  partSpace,
  entryText,
}: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'space'> & {
  /** The space between two parts of the card, from `partSpace`. */
  partSpace: (above: RowPart, below: Exclude<RowPart, 'title'>) => number
  /** Draws an entry with no button, from `paneAskTree`. */
  entryText: (en: AskEntry) => JSX.Element
} & Pick<PaneRowKeys, 'keyedButton'> &
  Pick<PaneRowFrame, 'desktopFrame'> &
  Pick<ReturnType<typeof paneDesktopTree>, 'desktopTreeLine'> &
  Pick<PaneRowLines, 'gutterMark' | 'sideAge'>) {
  const line = (rowId: string, en: AskEntry, above: AskEntry | undefined, widthPt: number) =>
    en.options ? (
      <Box key={en.key} flexDirection="row" columnGap={space.buttonGap}>
        {en.options.map(keyedButton(rowId, false, widthPt))}
      </Box>
    ) : en.option ? (
      <Box key={en.key} flexDirection="row">
        {keyedButton(rowId, false, widthPt)(en.option)}
      </Box>
    ) : en.drawn ? (
      <Box key={en.key} flexDirection="column">
        {en.drawn}
      </Box>
    ) : (
      <Box key={en.key} marginTop={partSpace(above?.part ?? 'title', en.part)} paddingLeft={DESKTOP_ANSWER_LABEL_CELLS}>
        {entryText(en)}
      </Box>
    )

  return ({
    row,
    branches,
    text,
    textEnd,
    textRoom,
    result,
    gapY,
  }: {
    row: Row
    /** What the trunk passes or leads to, from `rowEntries`. */
    branches: AskEntry[]
    /** The row's title and the text under it, down to the trunk. */
    text: (JSX.Element | null)[]
    /** The part `text` ends with. */
    textEnd: RowPart
    /** The width of the title's text column, in points. */
    textRoom: number
    /** The status of a press under the buttons, one step in. */
    result: JSX.Element | null
    gapY: number
  }) => {
    const { step, trunk, armEnd } = openRowColumns(textRoom)
    const groups = answerGroups(branches)

    return (
      <Box
        key={`row-${row.id}`}
        flexDirection="row"
        marginY={gapY}
        borderStyle="single"
        borderColor="#0000"
        paddingTop={space.rowPad}
        paddingBottom={space.rowPad}
        {...(pal.selection ? { backgroundColor: pal.selection } : {})}
      >
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} position="relative">
          <Box key={`view-${row.id}`} position="absolute" top={0} bottom={0} left={0} width={1} />
          {desktopFrame({
            key: `row-${row.id}-title`,
            markCells: DESKTOP_MARK_CELLS,
            isBordered: false,
            padY: 0,
            padBelow: 0,
            mark: gutterMark(row),
            side: <Text color={pal.selectionFaint ?? pal.faint}>{sideAge(row)}</Text>,
            children: text,
          })}
          {groups.map((group, n) => {
            const above = groups[n - 1]
            const below = groups[n + 1]
            const key = `row-${row.id}-${group.answer.key}`
            const { pos, drawn, isTextLine } = group.answer
            const lines = [group.answer, ...group.notes]
            // Two frames split the space between them, so the trunk's piece in each reaches the other's.
            const padY = above
              ? partSpace(groupEnd(above), group.answer.part) / 2
              : partSpace(textEnd, group.answer.part)
            const padBelow = below ? partSpace(groupEnd(group), below.answer.part) / 2 : 0

            return desktopFrame({
              key,
              markCells: DESKTOP_MARK_CELLS + step / DESKTOP_CELL_PT,
              isBordered: false,
              padY,
              padBelow,
              hasSide: drawn === undefined,
              tree: pos
                ? desktopTreeLine(`${key}-tree`, pos, {
                    at: DESKTOP_MARK_CELLS + trunk / DESKTOP_CELL_PT,
                    arm: (armEnd - trunk) / DESKTOP_CELL_PT,
                    edge: above ? padY : padY - desktopPad(OPEN_TRUNK_TOP_PT),
                    edgeBelow: padBelow,
                    seam: 0,
                    armAt: isTextLine ? TEXT_ARM_AT : ANSWER_ARM_AT,
                  })
                : null,
              children: lines.map((en, k) => line(row.id, en, lines[k - 1], textRoom - step)),
            })
          })}
          {result
            ? desktopFrame({
                key: `row-${row.id}-result`,
                markCells: DESKTOP_MARK_CELLS,
                isBordered: false,
                padY: 0,
                padBelow: 0,
                hasSide: false,
                children: result,
              })
            : null}
        </Box>
      </Box>
    )
  }
}
