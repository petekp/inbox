import { foldKey } from './fold-keys'
import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { DESKTOP_CELL_PT, STATUS_PAD_Y } from './pane-sizes'
import type { PaneStatusBlocks } from './pane-status-block'
import type { paneStatusGoal } from './pane-status-goal'
import { desktopFrameLines, desktopTextLines, plus } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { foldGlyph } from '../../core/view/fold-chevron'
import { CONTROL_GAP_PT, LIST_GAP_PT, SECTION_GAP_PT } from '../../core/view/layout'
import { GOAL_KEYS_ID, goalKeyPlan } from '../../core/view/status-keys'
import {
  OTHER_GOALS_HEADING,
  SOMETHING_ELSE_ID,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  suggestedPart,
} from '../../core/view/suggested-goals'
import type { SuggestedPart } from '../../core/view/suggested-goals'

/** The goals the Status page suggests, in the terminal and desktop looks. */
export function paneStatusSuggested(
  {
    look,
    Box,
    pal,
    view,
    foldRow,
    foldButton,
    markGlyph,
    markWidth,
    statusSpans,
  }: Pick<
    PaneStatusCtx,
    'look' | 'Box' | 'pal' | 'view' | 'foldRow' | 'foldButton' | 'markGlyph' | 'markWidth' | 'statusSpans'
  >,
  { goalDraft, isBlockSelected, block, blockWidth, markInset, paragraph, space }: PaneStatusBlocks,
  { goalHeading, goalField }: Pick<ReturnType<typeof paneStatusGoal>, 'goalHeading' | 'goalField'>,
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
  const page = view.statusPage
  const stepWidth = look === 'desktop' ? blockWidth - markInset * DESKTOP_CELL_PT : blockWidth - markWidth - 1
  const stepLine = (name: string, n: number): Drawn => {
    const key = `suggested-step-${n}`
    const text = statusSpans(`${key}-text`, [{ text: name, isMuted: true }], stepWidth)

    return {
      el: (
        <Box key={key} flexDirection="row" alignItems="flex-start">
          <Box width={markInset} flexShrink={0}>
            {markGlyph({ text: SUGGESTED_STEP_MARK, isRunning: false }, key, pal.muted)}
          </Box>
          <Box flexDirection="column" flexShrink={1} flexGrow={1}>
            {text.el}
          </Box>
        </Box>
      ),
      lines: text.lines,
    }
  }
  /** The suggestion the page leads with. The field Edit opens takes its name's place, and its buttons leave. */
  const leadBlock = ({ lead, keys, fieldAt }: SuggestedPart): Drawn => {
    const name =
      fieldAt === 'lead'
        ? [...goalField(0, page), space('suggested-field-space', CONTROL_GAP_PT)]
        : [statusSpans('suggested-goal', [{ text: lead.text, bold: true }], blockWidth)]
    const buttons =
      keys.length === 0
        ? []
        : [
            space('suggested-keys-space', CONTROL_GAP_PT),
            ...keysRow(lead.id, statusKeys({ id: lead.id, keys }), blockWidth),
          ]

    return block(
      `status-${lead.id}`,
      [
        ...name,
        paragraph('suggested-evidence', lead.evidence),
        space('suggested-steps-space', LIST_GAP_PT),
        ...lead.steps.map(stepLine),
        ...buttons,
      ],
      isBlockSelected(lead.id),
    )
  }
  /** Another suggestion, whose press makes it the one the page leads with. */
  const otherLine = ({ id, text }: SuggestedPart['others'][number]): Drawn => {
    const key = foldKey(id)
    const pick = () => toggleFold(id)
    const pad = { padY: STATUS_PAD_Y, padBelow: STATUS_PAD_Y }
    const line = `${text} ${foldGlyph(false)}`

    return look === 'desktop'
      ? {
          el: <Box key={`status-${id}`}>{foldRow(key, text, false, pick, pad, { textAt: 0, isMuted: false })}</Box>,
          lines: plus(desktopTextLines(line, blockWidth), desktopFrameLines(STATUS_PAD_Y)),
        }
      : block(
          `status-${id}`,
          [
            {
              el: foldButton(key, text, false, pick, { isMuted: false }),
              lines: statusSpans(key, [{ text: line }], blockWidth).lines,
            },
          ],
          isBlockSelected(id),
        )
  }
  /** The line that sets another goal, or the field it opened. */
  const lastLine = ({ somethingElse, fieldAt }: SuggestedPart): Drawn =>
    block(
      `status-${SOMETHING_ELSE_ID}`,
      fieldAt === 'something-else'
        ? goalField(0, page)
        : keysRow(SOMETHING_ELSE_ID, statusKeys({ id: SOMETHING_ELSE_ID, keys: [somethingElse] }), blockWidth),
      isBlockSelected(SOMETHING_ELSE_ID),
    )

  /** The page's first lines while it suggests goals, or none. With no goal, the goal's Undo sits on their heading. */
  return (): Drawn[] => {
    const part = suggestedPart(page, isUnfolded, goalDraft)
    if (part === null) return []
    const headingKeys = page.goal === null ? statusKeys({ id: GOAL_KEYS_ID, keys: goalKeyPlan(page) }) : []
    const headingId = page.goal === null ? `status-${GOAL_KEYS_ID}` : 'suggested-heading'
    const isHeadingSelected = page.goal === null && isBlockSelected(GOAL_KEYS_ID)

    return [
      block(headingId, goalHeading(SUGGESTED_HEADING, headingKeys), isHeadingSelected),
      leadBlock(part),
      ...(part.others.length === 0
        ? [space('suggested-last-space', CONTROL_GAP_PT)]
        : [
            space('suggested-others-space', SECTION_GAP_PT),
            block('suggested-others-heading', goalHeading(OTHER_GOALS_HEADING, [])),
            ...part.others.map(otherLine),
          ]),
      lastLine(part),
    ]
  }
}
