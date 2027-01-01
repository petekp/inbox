import { emptyTab } from '../../core/view/empty-tab'
import { GOAL_HEADING, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { GOAL_KEYS_ID, goalKeyPlan } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import { isFieldInSuggestions, SUGGESTED_HEADING } from '../../core/view/suggested-goals'
import type { TabView as View } from './core'
import { ProgressBar } from './tab-goal-bar'
import { connectorMotion, lineMotion } from './tab-line-steps'
import { EmptyState, markClassOf, MarkGlyph } from './tab-parts'
import { ResultView } from './tab-result'
import { tabState } from './tab-state'
import { DecidedLines } from './tab-status-decided'
import { GoalField } from './tab-status-field'
import { Keys, StatusRows } from './tab-status-line'
import { lastPadBelow, listPads } from './tab-status-pads'
import { goalLineMotion, statusRowMotion, suggestedMotion } from './tab-status-steps'
import type { DrawnStatus, SuggestedLine } from './tab-status-steps'
import { SuggestedGoals } from './tab-status-suggested'
import { HeadLineView, SinceNote } from './tab-status-summary'
import { errorOf } from './tab-ui'
import { DrawnRows } from './tab-work-fold-steps'

/** The goals the page suggests while a met goal is on it, above the goal's section. */
const SuggestedSection = ({ page, line }: { page: StatusPage; line: SuggestedLine }) => (
  <section class="unruled" {...lineMotion(suggestedMotion(line.id))}>
    <div class="goal-heading suggested-heading">
      <span class="goal-title">{SUGGESTED_HEADING}</span>
      <span class="goal-rule" />
    </div>
    <div class="status-head">
      <SuggestedGoals page={page} suggested={line.suggested} />
    </div>
  </section>
)

/**
 * The goal's section, on every page that is not empty: its heading row, the title, a rule and the goal's buttons at
 * the right edge, then the goal's text with its progress bar, or the line that says no goal is set. The
 * summary, the line of choices the agent made alone and what changed since the person left follow, then the steps left,
 * each with its rows on the lines under it, and the fold of finished ones. A met goal's heading hangs its ✓ in the mark
 * column, and its lines start at the text column. While the person types a goal, the field takes the text's place and
 * the buttons leave the heading.
 * The buttons wrap under the rule, still at the right, when they do not fit beside the title. With no goal, the goals the
 * page suggests take the place of the goal's text, and the field opens among them.
 */
function GoalSection({ page, drawn }: { page: StatusPage; drawn: DrawnStatus }) {
  const g = page.goal
  const isSuggesting = isFieldInSuggestions(page)
  const isTyping = tabState.ui.typing === GOAL_KEYS_ID && !isSuggesting
  const keys = goalKeyPlan(page)
  const noGoal = isSuggesting ? (
    <SuggestedGoals page={page} suggested={page.suggested} />
  ) : (
    <p class="muted">{NO_GOAL_TEXT}</p>
  )
  const text = g ? <h1>{g.text}</h1> : noGoal
  const heading = isSuggesting ? SUGGESTED_HEADING : GOAL_HEADING
  const mark = g?.mark ?? null
  const { steps } = drawn
  const pads = listPads(steps, goalLineMotion)
  const stepsMotion = connectorMotion(steps.map(r => goalLineMotion(r.id)))

  return (
    <section style={{ '--last-row-pad': `${lastPadBelow(steps, pads, goalLineMotion)}px` }}>
      <div class={mark ? 'goal-heading marked' : 'goal-heading'} data-motion="goal-heading">
        {mark ? (
          <span class={`${markClassOf(mark.tone, false)} goal-mark`}>
            <MarkGlyph text={mark.mark} />
          </span>
        ) : null}
        <span class={mark?.tone ? `goal-title tone-${mark.tone}` : 'goal-title'}>{g?.label ?? heading}</span>
        <span class="goal-rule" />
        {isTyping || keys.length === 0 ? null : (
          <span class="goal-actions">
            {keys.map((k, n) => (
              <span key={k.label} class="goal-action">
                <Keys keys={[k]} />
                <span class="muted goal-sep">{n < keys.length - 1 ? '·' : ''}</span>
              </span>
            ))}
          </span>
        )}
      </div>
      <div class="status-head goal" data-motion="goal-head">
        <div class="goal-text" data-motion="goal-text">
          {isTyping ? <GoalField page={page} /> : text}
        </div>
        {drawn.bar.map(l => (
          <ProgressBar key={l.id} {...l} />
        ))}
        {drawn.result.map(l => (
          <ResultView key={l.id} line={l} />
        ))}
        {drawn.head.map(l => (
          <HeadLineView key={l.id} line={l} />
        ))}
        <GoalError />
        <DecidedLines {...drawn.decided} />
      </div>
      {drawn.note.map(l => (
        <SinceNote key={l.id} {...l} text={drawn.noteText} />
      ))}
      {steps.length > 0 ? (
        <div class={stepsMotion ? `list steps ${stepsMotion}` : 'list steps'}>
          <StatusRows rows={steps} motionOf={goalLineMotion} />
        </div>
      ) : null}
    </section>
  )
}

/**
 * Set a goal, or the field it opened, under the empty page's centred text. Its height glides as
 * the field opens or closes, so the centred text moves with it.
 */
function SetGoal({ page, keys, isFieldOpen }: { page: StatusPage; keys: StatusKey[]; isFieldOpen: boolean }) {
  return (
    <div class="status-head" data-motion="empty-goal">
      {isFieldOpen ? <GoalField page={page} /> : <Keys keys={keys} />}
      <GoalError />
    </div>
  )
}

/** Why the last goal press failed, drawn in the goal's section, or under Set a goal on the empty page. */
function GoalError() {
  const error = errorOf(GOAL_KEYS_ID)

  return error ? <p class="tone-error">{error}</p> : null
}

export function StatusTab({ v, drawn }: { v: View; drawn: DrawnStatus }) {
  const page = v.statusPage
  const empty = emptyTab(v, { tab: 'overview', isGoalFieldOpen: tabState.ui.typing === GOAL_KEYS_ID })
  if (empty)
    return (
      <EmptyState empty={empty}>
        {empty.under?.is === 'set-goal' ? <SetGoal page={page} {...empty.under} /> : null}
      </EmptyState>
    )

  return (
    <DrawnRows.Provider value={drawn}>
      <main class="status-page">
        {drawn.suggested.map(line => (
          <SuggestedSection key={line.id} page={page} line={line} />
        ))}
        <GoalSection page={page} drawn={drawn} />
        {drawn.parts.length > 0 ? (
          <section class="unruled">
            <div class="list">
              <StatusRows rows={drawn.parts} motionOf={statusRowMotion} />
            </div>
          </section>
        ) : null}
      </main>
    </DrawnRows.Provider>
  )
}
