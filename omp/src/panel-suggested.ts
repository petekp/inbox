import { goalKeyPlan } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import {
  OTHER_GOALS_HEADING,
  SOMETHING_ELSE_ID,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  openGoalDraft,
  suggestedPart,
} from '../../core/view/suggested-goals'
import type { GoalFieldPlace } from '../../core/view/suggested-goals'
import type { PanelUi } from './panel'
import { goalEntry, goalFieldLines, headingEntry } from './panel-goal'
import type { Entry } from './panel-lines'
import { foldLine, PAGE_MARK_AT, pageButtonLines, pageLine, partHeading } from './panel-page'
import { indented } from './panel-text'

const BLANK = goalEntry(null, () => [''])

/** The id of the lines the goal's field is drawn in, by its place. */
const GOAL_FIELD_AT: Record<GoalFieldPlace, string> = {
  lead: 'suggested-goal-field',
  'something-else': SOMETHING_ELSE_ID,
}

const partOf = (page: StatusPage, ui: PanelUi) =>
  suggestedPart(page.suggested, id => ui.statusUnfolded.includes(id), openGoalDraft(ui))

/**
 * The page's first lines while it suggests goals, or none: the best one with its evidence, steps and buttons, the rest,
 * then the line that sets another goal, or the field it opened. The field Edit opens takes the best one's name's place,
 * and its buttons leave. With no goal, the goal's Undo sits on their heading.
 */
export function suggestedEntries(page: StatusPage, ui: PanelUi): Entry[] {
  const part = partOf(page, ui)
  if (part === null) return []
  const { lead, keys, others, somethingElse, fieldAt } = part

  return [
    headingEntry({ title: SUGGESTED_HEADING, mark: null }, page.goal === null ? goalKeyPlan(page) : []),
    ...(fieldAt === 'lead' ? [goalEntry(GOAL_FIELD_AT.lead, d => goalFieldLines(d, PAGE_MARK_AT)), BLANK] : []),
    goalEntry(lead.id, (d, isSelected) => {
      const { width, style: s } = d
      const name = fieldAt === 'lead' ? [] : indented(lead.text, PAGE_MARK_AT, width, Infinity, s.bold)
      const buttons =
        keys.length === 0 ? [] : ['', ...pageButtonLines({ id: lead.id, keys }, d, isSelected, PAGE_MARK_AT)]

      return [
        ...name,
        ...indented(lead.evidence, PAGE_MARK_AT, width, Infinity, s.dim),
        '',
        ...lead.steps.flatMap(step => pageLine(d, PAGE_MARK_AT, s.dim(SUGGESTED_STEP_MARK), step, s.dim)),
        ...buttons,
      ]
    }),
    BLANK,
    ...(others.length === 0
      ? []
      : [goalEntry(null, d => [partHeading(OTHER_GOALS_HEADING, d.width, d.style, PAGE_MARK_AT)])]),
    ...others.map(({ id, text }) =>
      goalEntry(id, (d, isSelected) =>
        foldLine(d, text, { isOpen: false, isSelected, at: PAGE_MARK_AT, paint: t => t }),
      ),
    ),
    goalEntry(SOMETHING_ELSE_ID, (d, isSelected) =>
      fieldAt === 'something-else'
        ? goalFieldLines(d, PAGE_MARK_AT)
        : pageButtonLines({ id: SOMETHING_ELSE_ID, keys: [somethingElse] }, d, isSelected, PAGE_MARK_AT),
    ),
  ]
}

/** The target the panel scrolls to while the person types a goal: the field's own lines. */
export function typedTarget(page: StatusPage, ui: PanelUi): { id: string } | null {
  const fieldAt = partOf(page, ui)?.fieldAt ?? null

  return fieldAt === null ? null : { id: GOAL_FIELD_AT[fieldAt] }
}
