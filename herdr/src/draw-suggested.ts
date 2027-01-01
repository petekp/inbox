import {
  OTHER_GOALS_HEADING,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  suggestedPart,
} from '../../core/view/suggested-goals'
import { GOAL_KEYS_ID, goalKeyPlan } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import type { Block } from './blocks'
import { headNote, headTitle, keyButtons, markOf } from './draw-status'
import type { StatusUi } from './draw-status'

const keysLine = (id: string, buttons: ReturnType<typeof keyButtons>): Block => ({
  kind: 'line',
  id,
  text: null,
  under: null,
  buttons,
  areButtonsFirst: true,
  feedback: null,
})

/**
 * The page's first blocks while it suggests goals, or none: the best one with its evidence, steps and buttons, the rest,
 * then the line that sets another goal, or the field it opened. The field Edit opens takes the best one's name's place,
 * and its buttons leave. With no goal, the goal's Undo sits on their heading.
 */
export function suggestedBlocks(
  page: StatusPage,
  ui: Pick<StatusUi, 'isUnfolded' | 'goalField' | 'goalDraft'>,
): Block[] {
  const part = suggestedPart(page, ui.isUnfolded, ui.goalDraft)
  if (part === null) return []
  const { lead, keys, others, somethingElse, fieldAt } = part
  const field: Block | null = ui.goalField && { kind: 'field', id: 'goal field', field: ui.goalField, isAtEdge: true }
  const name = headTitle(page.goal === null ? 'goal text' : 'suggested goal', lead.text)

  return [
    {
      kind: 'heading',
      id: page.goal === null ? 'goal heading' : 'suggested heading',
      text: SUGGESTED_HEADING,
      count: null,
      mark: null,
      buttons: page.goal === null ? keyButtons(GOAL_KEYS_ID, goalKeyPlan(page)) : [],
      isLabel: true,
    },
    fieldAt === 'lead' && field ? field : name,
    headNote('suggested evidence', lead.evidence, 'muted'),
    ...lead.steps.map((step, n): Block => ({
      kind: 'status',
      id: `suggested step ${n}`,
      depth: 0,
      mark: markOf(SUGGESTED_STEP_MARK, null, false),
      name: step,
      isBold: false,
      nameLevel: 'muted',
      stall: null,
      under: [],
      buttons: [],
    })),
    ...(keys.length === 0 ? [] : [keysLine('suggested keys', keyButtons('suggested', keys))]),
    { kind: 'gap', id: 'gap suggested others' },
    ...(others.length === 0 ? [] : [{ kind: 'rule', id: 'suggested others', text: OTHER_GOALS_HEADING } as const]),
    ...others.map(({ id, text }): Block => ({
      kind: 'fold',
      id,
      depth: 0,
      text,
      isOpen: false,
      isAtEdge: true,
      isPlain: true,
      change: { toggleFold: id },
    })),
    fieldAt === 'something-else' && field
      ? field
      : keysLine('suggested something else', keyButtons('something else', [somethingElse])),
  ]
}
