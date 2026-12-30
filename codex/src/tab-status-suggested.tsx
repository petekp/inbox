import type { StatusPage } from '../../core/view/status-page'
import { openGoalDraft, OTHER_GOALS_HEADING, SUGGESTED_STEP_MARK, suggestedPart } from '../../core/view/suggested-goals'
import type { SuggestedGoal, SuggestedPart } from '../../core/view/suggested-goals'
import { MarkGlyph } from './tab-parts'
import { tabState } from './tab-state'
import { GoalField } from './tab-status-field'
import { Keys } from './tab-status-line'
import { ChangedText } from './tab-status-name'
import { dispatch } from './tab-ui'

/** The suggestion the page leads with. The field Edit opens takes its name's place, and its buttons leave. */
function Lead({ page, part: { lead, keys, fieldAt } }: { page: StatusPage; part: SuggestedPart }) {
  return (
    <>
      {fieldAt === 'lead' ? (
        <GoalField page={page} />
      ) : (
        <h1>
          <ChangedText text={lead.text} />
        </h1>
      )}
      <p class="muted">
        <ChangedText text={lead.evidence} />
      </p>
      <ul class="suggested-steps muted">
        {lead.steps.map((step, n) => (
          <li key={n}>
            <span class="mark">
              <MarkGlyph text={SUGGESTED_STEP_MARK} />
            </span>
            <ChangedText text={step} />
          </li>
        ))}
      </ul>
      <Keys keys={keys} />
    </>
  )
}

/** Another suggestion, whose press makes it the one the page leads with. */
const OtherGoal = ({ id, text }: Pick<SuggestedPart['others'][number], 'id' | 'text'>) => (
  <button type="button" class="suggested-other" onClick={() => dispatch([{ type: 'status-fold', id, isOpen: null }])}>
    <ChangedText text={text} />
  </button>
)

/** The goals the page suggests, under their heading: the best with its buttons, the rest, and the line that sets another. */
export function SuggestedGoals({ page, suggested }: { page: StatusPage; suggested: readonly SuggestedGoal[] }) {
  const part = suggestedPart(
    { ...page, suggested },
    id => tabState.ui.statusUnfolded.includes(id),
    openGoalDraft(tabState.ui),
  )
  if (part === null) return null

  return (
    <div class="suggested">
      <Lead page={page} part={part} />
      {part.others.length === 0 ? null : (
        <>
          <div class="part-rule suggested-or">{OTHER_GOALS_HEADING}</div>
          {part.others.map((other, n) => (
            <OtherGoal key={n} id={other.id} text={other.text} />
          ))}
        </>
      )}
      {part.fieldAt === 'something-else' ? <GoalField page={page} /> : <Keys keys={[part.somethingElse]} />}
    </div>
  )
}
