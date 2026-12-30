import { GOAL_KEYS_ID, goalEditOf, goalKeyPlan } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import {
  OTHER_GOALS_HEADING,
  SOMETHING_ELSE_ID,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  suggestedPart,
} from '../../core/view/suggested-goals'
import type { PanelUi } from './panel'
import { goalEntry, goalFieldLines, headingEntry } from './panel-goal'
import type { Entry } from './panel-lines'
import { foldLine, PAGE_MARK_AT, pageButtonLines, pageLine, partHeading } from './panel-page'
import { indented } from './panel-text'

const BLANK = goalEntry(null, () => [''])

/**
 * The page's first lines while it suggests goals, or none: the best one with its evidence, steps and buttons, the rest,
 * then the line that sets another goal, or the field that line or Edit opened. With no goal, the goal's Undo sits on
 * their heading.
 */
export function suggestedEntries(page: StatusPage, ui: PanelUi): Entry[] {
  const part = suggestedPart(page.suggested, id => ui.statusUnfolded.includes(id))
  if (part === null) return []
  const { lead, keys, others, somethingElse } = part
  const isTyping = goalEditOf(ui) === 'typing'

  return [
    headingEntry({ title: SUGGESTED_HEADING, mark: null }, page.goal === null ? goalKeyPlan(page) : []),
    goalEntry(lead.id, (d, isSelected) => {
      const { width, style: s } = d

      return [
        ...indented(lead.text, PAGE_MARK_AT, width, Infinity, s.bold),
        ...indented(lead.evidence, PAGE_MARK_AT, width, Infinity, s.dim),
        '',
        ...lead.steps.flatMap(step => pageLine(d, PAGE_MARK_AT, s.dim(SUGGESTED_STEP_MARK), step, s.dim)),
        '',
        ...pageButtonLines({ id: lead.id, keys }, d, isSelected, PAGE_MARK_AT),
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
      isTyping
        ? goalFieldLines(d, PAGE_MARK_AT)
        : pageButtonLines({ id: SOMETHING_ELSE_ID, keys: [somethingElse] }, d, isSelected, PAGE_MARK_AT),
    ),
  ]
}

/** The target the panel scrolls to while the person types: the goal's field, which opens under the suggestions. */
export const typedTarget = (typing: string): { id: string } | null =>
  typing === GOAL_KEYS_ID ? { id: SOMETHING_ELSE_ID } : null
