import type { PaneStatusGoalCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { DESKTOP_CELL_PT, DESKTOP_HAIR_LINES } from './pane-sizes'
import { desktopButtonPt, desktopTextPt } from './desktop-metrics'
import { cellWidth } from '../../core/domain/text'
import { DESKTOP_BUTTON_LINES, exactly } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import type { PaneStatusBlocks } from './pane-status-block'
import type { GoalBar } from '../../core/view/goal-bar'
import type { GoalBlock } from '../../core/view/status-goal-page'
import { GOAL_HEADING, goalNotes, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { isGoalBarShown } from '../../core/view/goal-bar'
import { paneGoalBar } from './pane-goal-bar'
import { uncounted } from './pane-status-field'
import type { paneStatusField } from './pane-status-field'
import { GOAL_FIELD, GOAL_KEYS_ID, goalKeyPlan, goalSubmitLabel, type StatusKey } from '../../core/view/status-keys'
import { isFieldInSuggestions } from '../../core/view/suggested-goals'
import type { StatusPage } from '../../core/view/status-page'
import { WAS_PREFIX } from '../../core/view/status-page'
import { STALL_GAP, WAS_LEVEL } from '../../core/view/status-page-parts'

/** The goal, its bar and its text field, in the terminal and desktop looks. */
export function paneStatusGoal(
  { look, Box, Text, pal, goalEdit, svgCell, markGlyph, keyRow, terminalKeyCells }: PaneStatusGoalCtx,
  {
    isTypingGoal,
    isBlockSelected,
    block,
    blockWidth,
    markInset,
    insetWidth,
    inset,
    wrapped,
    paragraph,
  }: PaneStatusBlocks,
  {
    keysRow,
    statusKeys,
    statusField,
  }: {
    statusKeys: (t: StatusTarget) => KeyAction[]
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusField: ReturnType<typeof paneStatusField>
  },
) {
  const field = (inset: number, page: StatusPage) =>
    statusField(inset, { id: GOAL_KEYS_ID, placeholder: GOAL_FIELD.placeholder, submit: goalSubmitLabel(page) })
  /** A cell's width in the units a heading measures in: one cell in the terminal, its points on desktop. */
  const markCellWidth = look === 'desktop' ? DESKTOP_CELL_PT : 1
  /** The cells the terminal draws `keys` in on one line, `STALL_GAP` between them, or the points desktop draws them in. */
  const keysWidth = (keys: KeyAction[]) =>
    look === 'desktop'
      ? keys.reduce((n, k) => n + desktopButtonPt(k.label, true), (keys.length - 1) * desktopTextPt(STALL_GAP))
      : keys.reduce((n, k) => n + terminalKeyCells(k), (keys.length - 1) * cellWidth(STALL_GAP))
  /** The goal's buttons with a dim `STALL_GAP` between them, as the old "Goal · Edit" line drew them. */
  const headingKeys = (keys: KeyAction[]) => (
    <Box flexDirection="row" alignItems="center">
      {keys.flatMap((k, n) => [
        ...(n > 0
          ? [
              <Text key={`goal-key-gap-${n}`} color={pal.muted}>
                {STALL_GAP}
              </Text>,
            ]
          : []),
        <Box key={`goal-key-${k.key}`} flexShrink={0}>
          {keyRow(GOAL_KEYS_ID, [k])}
        </Box>,
      ])}
    </Box>
  )
  /** A rule between the heading's title and its buttons, filling the room left. The selection color hides the divider's, so a selected heading's rule is muted. */
  const headingRule = (key: string, cells: number, isSelected: boolean, isAtEdge: boolean) =>
    look === 'desktop' ? (
      <Box
        key={key}
        flexGrow={1}
        marginLeft={1}
        marginRight={isAtEdge ? 0 : 1}
        height={DESKTOP_HAIR_LINES}
        backgroundColor={pal.divider}
      />
    ) : (
      <Text key={key} color={isSelected ? pal.muted : pal.divider}>
        {` ${'─'.repeat(Math.max(4, cells))}`}
      </Text>
    )
  /**
   * The goal's heading row: its title, a rule, then the goal's buttons at the right edge. When the buttons do not fit
   * beside the title with a short rule, the rule runs to the edge and the buttons wrap under it, still at the right.
   */
  const goalHeading = (label: string, keys: KeyAction[], mark: GoalBlock['mark'] = null): Drawn[] => {
    const markCells = mark === null ? 0 : markInset
    const titleWidth = (look === 'desktop' ? desktopTextPt(label) : cellWidth(label)) + markCells * markCellWidth
    const minRule = look === 'desktop' ? 4 * DESKTOP_CELL_PT : 6
    const isBeside = keys.length > 0 && titleWidth + minRule + keysWidth(keys) <= blockWidth
    const row = (cells: number, withKeys: boolean): JSX.Element => (
      <Box key={withKeys ? 'goal-heading' : 'goal-heading-title'} flexDirection="row" alignItems="center">
        {mark === null ? null : (
          <Box width={markCells} flexShrink={0}>
            {markGlyph(
              { text: mark.mark, isRunning: false },
              GOAL_KEYS_ID,
              mark.tone ? pal.mark[mark.tone] : pal.muted,
            )}
          </Box>
        )}
        <Text color={mark?.tone ? pal.mark[mark.tone] : pal.muted}>{label}</Text>
        {headingRule('goal-heading-rule', cells, keys.length > 0 && isBlockSelected(GOAL_KEYS_ID), !withKeys)}
        {withKeys ? (
          <Box flexShrink={0} marginLeft={look === 'terminal' ? 1 : 0}>
            {headingKeys(keys)}
          </Box>
        ) : null}
      </Box>
    )
    if (isBeside)
      return [
        {
          el: row(blockWidth - titleWidth - keysWidth(keys) - 2, true),
          lines: look === 'desktop' ? { least: 1, most: DESKTOP_BUTTON_LINES } : exactly(1),
        },
      ]
    const keysUnder: Drawn[] =
      keys.length === 0
        ? []
        : [
            {
              el: (
                <Box key="goal-heading-keys" flexDirection="row">
                  <Box flexGrow={1} />
                  <Box flexShrink={0}>{headingKeys(keys)}</Box>
                </Box>
              ),
              lines:
                look === 'desktop'
                  ? { least: 1, most: DESKTOP_BUTTON_LINES }
                  : keysWidth(keys) <= blockWidth
                    ? exactly(1)
                    : null,
            },
          ]
    return [{ el: row(blockWidth - titleWidth - 1, false), lines: exactly(1) }, ...keysUnder]
  }
  /**
   * The goal, first on every page that is not empty: its heading row with the goal's buttons at its right, then the
   * goal's text with its bar and its Prev line, or the line that says no goal is set. While the person types a goal, the
   * field and its Cancel take the text's place, and the buttons leave the heading.
   */
  const goalBlock = (page: StatusPage, bar: GoalBar | null): Drawn => {
    const g = page.goal
    const mark = g?.mark ?? null
    const width = mark === null ? blockWidth : insetWidth
    const goalText = g
      ? wrapped(
          <Box key="goal-text">
            <Text wrap="wrap" bold>
              {g.text}
            </Text>
          </Box>,
          g.text,
          width,
        )
      : paragraph('goal-none', NO_GOAL_TEXT)
    const isFieldHere = isTypingGoal && !isFieldInSuggestions(page)
    const isBarShown = isFieldInSuggestions(page) || isGoalBarShown(goalEdit)
    const keys = isFieldHere ? [] : statusKeys({ id: GOAL_KEYS_ID, keys: goalKeyPlan(page) })
    const wasColor = isBlockSelected(GOAL_KEYS_ID) ? (pal.selectionFaint ?? pal.faint) : pal[WAS_LEVEL]
    const under = [
      ...(isFieldHere ? field(mark === null ? 0 : markInset, page) : [goalText]),
      ...(bar && isBarShown ? [goalBarLine(bar, width)] : []),
      ...goalNotes(g)
        .filter(n => n.kind === 'was')
        .map(n => paragraph('goal-was', `${WAS_PREFIX}${n.text}`, width, wasColor)),
    ]

    return block(
      `status-${GOAL_KEYS_ID}`,
      [...goalHeading(g?.label ?? GOAL_HEADING, keys, mark), ...(mark === null ? under : [inset('goal-under', under)])],
      isBlockSelected(GOAL_KEYS_ID),
    )
  }
  /** The button that opens what the met goal made, and why its last press opened nothing. */
  const resultBlock = ({ goal }: StatusPage): Drawn[] => {
    const result = goal?.result
    if (!result || !isGoalBarShown(goalEdit)) return []
    const { id, key, note } = result
    const color = note?.tone === 'error' ? (pal.tone.error ?? pal.mark.error) : pal.muted
    const parts = [
      ...keysRow(id, statusKeys({ id, keys: [key] }), insetWidth),
      ...(note === null ? [] : [paragraph('goal-result-note', note.text, insetWidth, color)]),
    ]

    return [block(`status-${id}`, [inset('goal-result-under', parts)], isBlockSelected(id))]
  }
  const goalBarLine = (bar: GoalBar, width: number) =>
    paneGoalBar({ Box, Text, pal, look, svgCell }, bar, width / markCellWidth, isBlockSelected(GOAL_KEYS_ID))
  /** Set a goal, or the field it opened, with no frame, for the empty page's centred column. */
  const setGoalBare = (setGoal: { keys: StatusKey[]; isFieldOpen: boolean }, page: StatusPage): Drawn[] =>
    setGoal.isFieldOpen
      ? [
          uncounted(
            <Box key="goal-field-bare" flexDirection="column" width="100%">
              {field(0, page).map(p => p.el)}
            </Box>,
          ),
        ]
      : keysRow(GOAL_KEYS_ID, statusKeys({ id: GOAL_KEYS_ID, keys: setGoal.keys }), blockWidth)

  return { goalBlock, resultBlock, goalHeading, goalField: field, setGoalBare }
}
