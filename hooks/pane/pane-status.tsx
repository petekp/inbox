import type { UiPressArgument } from 'claude-code'
import type { PaneHandlers, PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { DESKTOP_HAIR_LINES, DESKTOP_SECTION_SPACE, TERMINAL_SECTION_GAP } from './pane-sizes'
import { emptyTab } from '../../core/view/empty-tab'
import { paneStatusBlocks } from './pane-status-block'
import { paneStatusField } from './pane-status-field'
import { paneStatusGoal } from './pane-status-goal'
import { paneStatusRow } from './pane-status-row'
import { paneStatusSteps } from './pane-status-steps'
import { paneStatusSummary } from './pane-status-summary'
import { desktopButtonLines, desktopSpaceLines, exactly, stacked, stackedIn } from './pane-status-tops'
import type { Drawn, RowTop } from './pane-status-tops'
import { GOAL_KEYS_ID, isStatusField } from '../../core/view/status-keys'

/** The Status tab in the terminal and desktop looks. */
export function paneStatus(
  ctx: PaneStatusCtx,
  handlers: Pick<
    PaneHandlers,
    | 'showRow'
    | 'runPress'
    | 'resume'
    | 'editDraft'
    | 'closeField'
    | 'sendTyped'
    | 'sendDraft'
    | 'startTyping'
    | 'selectStatusRow'
    | 'setStatusFold'
  >,
) {
  const {
    look,
    Box,
    statusKeyRow,
    view,
    isInline,
    keyRow,
    keyLines,
    typing,
    emptyState,
    sections,
    section,
    statusUnfolded,
  } = ctx
  const { showRow, runPress, resume, startTyping, selectStatusRow, setStatusFold } = handlers
  const isUnfolded = (id: string) => statusUnfolded.includes(id)
  const toggleFold = (id: string) => void setStatusFold(id, !isUnfolded(id))
  /**
   * A key row in a column `width` wide, in cells on the terminal and points on desktop. The terminal knows its lines
   * when one cell more would not wrap it differently.
   */
  const keysRow = (id: string, keys: KeyAction[], width: number): Drawn[] => {
    if (keys.length === 0) return []
    const el = <Box key={`${id}-keys`}>{keyRow(id, keys)}</Box>
    if (look === 'desktop')
      return [
        {
          el,
          lines: desktopButtonLines(
            keys.map(k => k.label),
            width,
          ),
        },
      ]
    const lines = keyLines(keys, [], width)
    const isKnown = lines === keyLines(keys, [], width + 1)

    return [{ el, lines: isKnown ? exactly(lines) : null }]
  }
  /**
   * Removes the goal and selects its Undo, or brings it back and selects Edit, then scrolls to the button and focuses it. The pressed button is gone, and the terminal would move its focus to the next button
   * drawn.
   */
  const pressGoal = async (action: 'remove-goal' | 'restore-goal', via: UiPressArgument) => {
    await runPress({ action, id: GOAL_KEYS_ID }, via)
    const next = action === 'remove-goal' ? 'restore-goal' : 'type-goal'
    await selectStatusRow(GOAL_KEYS_ID, `${next}-${GOAL_KEYS_ID}`)
  }
  const runKey = ({ press, kind }: StatusTarget['keys'][number], via: UiPressArgument) => {
    if (press.action === 'show-row') return showRow(press.tab, press.id)
    if (press.action === 'type-goal') return startTyping(GOAL_KEYS_ID, press.text)
    if (press.action === 'type-choice') return startTyping(press.id)
    if (press.action === 'undo') return runPress({ action: 'undo', id: press.id }, via)
    if (press.action === 'toggle-fold') return toggleFold(press.foldId)
    if (press.action === 'resume') return resume()
    if (press.action === 'pr-ask-review') return runPress(press, via, kind)
    return pressGoal(press.action, via)
  }
  const isTypingHere = typing !== null && isStatusField(typing)
  /** A target's buttons from its plan. Only the selected target's keys press it, so only that one names its keys. */
  const statusKeys = (t: StatusTarget): KeyAction[] =>
    t.keys.map(statusKey => {
      const { press, label, kind, hotkey, emphasis, isOut = false } = statusKey

      return {
        key: `${press.action}-${t.id}`,
        label,
        kind,
        emphasis,
        isOut,
        ...(t.id === statusKeyRow?.id && !isTypingHere ? { hotkey } : {}),
        onPress: via => runKey(statusKey, via),
      }
    })
  const keyFns = { keysRow, statusKeys, isUnfolded, toggleFold }
  const blocks = paneStatusBlocks(ctx)
  const statusField = paneStatusField(ctx, handlers, blocks.paragraph)
  const { goalBlock, setGoalBare } = paneStatusGoal(ctx, blocks, { ...keyFns, statusField })
  const summaryBlocks = paneStatusSummary(ctx, blocks, { ...keyFns, statusField })
  const stepsList = paneStatusSteps(ctx, { ...paneStatusRow(ctx, keyFns), ...keyFns })
  /** The padding a desktop section starts with, above its first part, in cells as written. */
  const sectionPadCells = isInline ? 0 : 1
  /** The Status page, and the first line of each step's, subject's and delegate's row, from the page's top. */
  const drawStatus = (): { el: JSX.Element; tops: Map<string, RowTop> } => {
    const page = view.statusPage
    const empty = emptyTab(view, { tab: 'overview', isGoalFieldOpen: blocks.isTypingGoal })
    if (empty) {
      const below = empty.under?.is === 'set-goal' ? setGoalBare(empty.under, page).map(p => p.el) : []

      return {
        el: (
          <Box flexDirection="column" flexGrow={1}>
            {emptyState(empty, below)}
          </Box>
        ),
        tops: new Map(),
      }
    }
    const list = stepsList()
    const shown = [
      { lines: [goalBlock(page, view.steps.goal?.bar ?? null), ...summaryBlocks()], padTop: sectionPadCells },
      // The space above the list counts its first line's padding, so that line sits `SECTION_GAP_PT` under the head.
      { lines: list.lines, padTop: Math.max(0, sectionPadCells - list.padAbove) },
    ]
      .filter(s => s.lines.length > 0)
      .map(({ lines, padTop }) =>
        stackedIn(
          section(
            lines.map(p => p.el),
            padTop,
          ),
          [
            ...(look === 'desktop'
              ? [{ el: <Box key="section-pad" />, lines: exactly(desktopSpaceLines(padTop)) }]
              : []),
            ...lines,
          ],
        ),
      )
    const desktopSectionGap =
      DESKTOP_HAIR_LINES +
      desktopSpaceLines(DESKTOP_SECTION_SPACE) +
      desktopSpaceLines(DESKTOP_SECTION_SPACE - sectionPadCells)
    const sectionGap = look === 'desktop' ? desktopSectionGap : TERMINAL_SECTION_GAP

    return {
      // No hairline sits between the head and the list: with no goal the list starts with a part's own rule.
      el: sections(
        shown.map(p => p.el),
        [1],
      ),
      tops: new Map(stacked(shown, sectionGap).tops),
    }
  }
  let drawn: ReturnType<typeof drawStatus> | null = null
  const drawnStatus = () => (drawn ??= drawStatus())
  const statusView = () => drawnStatus().el
  /** The first line of each step's, subject's and delegate's row, from the top of `statusView`. */
  const statusTops = () => drawnStatus().tops

  return { statusKeys, statusView, statusTops }
}
