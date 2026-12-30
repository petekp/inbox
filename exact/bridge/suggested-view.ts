import {
  OTHER_GOALS_HEADING,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  suggestedPart,
} from '../../core/view/suggested-goals'
import type { SuggestedGoal } from '../../core/view/suggested-goals'
import type { StatusKey } from '../../core/view/status-keys'
import type { Result } from '../app.contract'

type Inbox = Result<'loadInbox'>
type StatusAction = Inbox['statusActions'][number]

/** What Status holds while it suggests no goal. */
export const NO_SUGGESTED: Inbox['statusSuggested'] = {
  label: '',
  text: '',
  evidence: '',
  stepMark: '',
  steps: [],
  actions: [],
  othersLabel: '',
  others: [],
}

/** The goals Status suggests, with `actionOf` giving each button. The last of `others` opens an empty goal field. */
export function projectSuggested(
  suggested: readonly SuggestedGoal[],
  isUnfolded: (id: string) => boolean,
  actionOf: (key: StatusKey) => StatusAction,
): Inbox['statusSuggested'] {
  const part = suggestedPart(suggested, isUnfolded)
  if (part === null) return NO_SUGGESTED
  const { lead, keys, others, somethingElse } = part

  return {
    label: SUGGESTED_HEADING,
    text: lead.text,
    evidence: lead.evidence,
    stepMark: SUGGESTED_STEP_MARK,
    steps: lead.steps,
    actions: keys.map(actionOf),
    othersLabel: others.length > 0 ? OTHER_GOALS_HEADING : '',
    others: [...others.map(o => o.key), somethingElse].map(actionOf),
  }
}
