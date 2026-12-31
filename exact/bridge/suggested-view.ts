import {
  OTHER_GOALS_HEADING,
  SUGGESTED_HEADING,
  SUGGESTED_STEP_MARK,
  suggestedPart,
} from '../../core/view/suggested-goals'
import { LIST_GAP_PT } from '../../core/view/layout'
import type { StatusKey } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import type { Result } from '../app.contract'
import { line } from './steps-view'

type Inbox = Result<'loadInbox'>
type StatusAction = Inbox['statusActions'][number]

/** What Status holds while it suggests no goal. */
export const NO_SUGGESTED: Inbox['statusSuggested'] = {
  id: 'suggested',
  nameId: 'name',
  label: '',
  text: '',
  evidence: '',
  steps: [],
  actions: [],
  othersLabel: '',
  others: [],
}

/** The goals `page` suggests, with `actionOf` giving each button. The last of `others` opens an empty goal field. */
export function projectSuggested(
  page: Pick<StatusPage, 'suggested' | 'goal'>,
  isUnfolded: (id: string) => boolean,
  actionOf: (key: StatusKey) => StatusAction,
): Inbox['statusSuggested'] {
  const part = suggestedPart(page, isUnfolded, null)
  if (part === null) return NO_SUGGESTED
  const { lead, keys, others, somethingElse } = part

  return {
    ...NO_SUGGESTED,
    label: SUGGESTED_HEADING,
    text: lead.text,
    evidence: lead.evidence,
    steps: lead.steps.map((name, n) =>
      line(`suggested step ${n}`, name, {
        ...{ kind: 'step', mark: SUGGESTED_STEP_MARK, isMutedName: true },
        ...{ padTop: LIST_GAP_PT, padBottom: 0 },
      }),
    ),
    actions: keys.map(actionOf),
    othersLabel: others.length > 0 ? OTHER_GOALS_HEADING : '',
    others: [...others.map(o => o.key), somethingElse].map(actionOf),
  }
}
