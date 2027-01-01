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
import { paneStatusSuggested } from './pane-status-suggested'
import { paneStatusSummary } from './pane-status-summary'
import { desktopButtonLines, desktopSpaceLines, exactly, stacked, stackedIn } from './pane-status-tops'
import type { Drawn, RowTop } from './pane-status-tops'
import { GOAL_RESULT_ID } from '../../core/domain/goal-result'
import { GOAL_KEYS_ID, isPrLinePress, isStatusField } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { isSuggestionId, suggestionId } from '../../core/view/suggested-goals'

type GoalPress = Extract<StatusKey['press'], { action: 'remove-goal' | 'restore-goal' | 'start-goal' | 'undo' }>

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
    | 'toggleStatusFold'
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
  const { showRow, runPress, resume, startTyping, selectStatusRow, toggleStatusFold } = handlers
  const isUnfolded = (id: string) => statusUnfolded.includes(id)
  /** Turns a fold, or leads the page with another suggested goal and focuses its Start this. */
  const toggleFold = async (id: string) => {
    await toggleStatusFold(id)
    if (isSuggestionId(id)) await selectStatusRow(id, `start-goal-${id}`)
  }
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
   * Runs a press on the goal, then selects the button that follows it, scrolls to it and focuses it: Undo after Remove
   * or Start this, Edit after Undo of Remove, and Start this after Undo of a start. The pressed button is gone, and the
   * terminal would move its focus to the next button drawn.
   */
  const pressGoal = async (press: GoalPress, via: UiPressArgument) => {
    const startedId = suggestionId(view.statusPage.goal?.text ?? '')
    await runPress({ ...press, id: GOAL_KEYS_ID }, via)
    if (press.action === 'undo') return selectStatusRow(startedId, `start-goal-${startedId}`)
    const next = { 'remove-goal': 'restore-goal', 'restore-goal': 'type-goal', 'start-goal': 'undo' }[press.action]
    await selectStatusRow(GOAL_KEYS_ID, `${next}-${GOAL_KEYS_ID}`)
  }
  const runKey = ({ press, kind }: StatusTarget['keys'][number], via: UiPressArgument) => {
    if (press.action === 'show-row') return showRow(press.tab, press.id)
    if (press.action === 'type-goal') return startTyping(GOAL_KEYS_ID, press.text)
    if (press.action === 'type-choice') return startTyping(press.id)
    if (press.action === 'undo' && press.id !== GOAL_KEYS_ID) return runPress({ action: 'undo', id: press.id }, via)
    if (press.action === 'toggle-fold') return toggleFold(press.foldId)
    if (press.action === 'resume') return resume()
    if (isPrLinePress(press)) return runPress(press, via, kind)
    if (press.action === 'open-result') return runPress({ action: press.action, id: GOAL_RESULT_ID }, via, kind)
    return pressGoal(press, via)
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
  const goalFns = paneStatusGoal(ctx, blocks, { ...keyFns, statusField })
  const { goalBlock, resultBlock, setGoalBare } = goalFns
  const suggestedBlocks = paneStatusSuggested(ctx, blocks, goalFns, keyFns)
  const summaryBlocks = paneStatusSummary(ctx, blocks, { ...keyFns, statusField })
  const stepsList = paneStatusSteps(ctx, { ...paneStatusRow(ctx, keyFns), ...keyFns, markInset: blocks.markInset })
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
    const suggested = suggestedBlocks()
    const isSuggestedAlone = page.goal === null && suggested.length > 0
    const goalLines = isSuggestedAlone ? [] : [goalBlock(page, view.steps.goal?.bar ?? null), ...resultBlock(page)]
    const shown = [
      { lines: suggested, padTop: sectionPadCells },
      { lines: [...goalLines, ...summaryBlocks()], padTop: sectionPadCells },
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
      // No hairline sits between the head and the list: each part of either starts with its own rule.
      el: sections(
        shown.map(p => p.el),
        shown.map((_, n) => n),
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
