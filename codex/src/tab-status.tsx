import { emptyTab } from '../../core/view/empty-tab'
import { FIELD_EMPHASIS } from '../../core/view/field-buttons'
import { ROW_COPY } from '../../core/view/rows'
import { GOAL_HEADING, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { GOAL_FIELD, GOAL_KEYS_ID, goalKeyPlan, goalSubmitLabel } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import type { TabView as View } from './core'
import { FieldKeys, keyClass, TextField } from './row-actions'
import { ProgressBar } from './tab-goal-bar'
import { connectorMotion } from './tab-line-steps'
import { EmptyState, markClassOf, MarkGlyph } from './tab-parts'
import { outOn } from './tab-press'
import { tabState } from './tab-state'
import { Keys, StatusRows } from './tab-status-line'
import { lastPadBelow, listPads } from './tab-status-pads'
import { goalLineMotion, statusRowMotion } from './tab-status-steps'
import type { DrawnStatus } from './tab-status-steps'
import { HeadLineView, SinceNote } from './tab-status-summary'
import { dispatch, errorOf, pressRow } from './tab-ui'
import { DrawnRows } from './tab-work-fold-steps'

/** The goal's text field, with its submit button and Cancel. Its draft stays until the goal arrives. */
function GoalField({ page }: { page: StatusPage }) {
  const draft = () => tabState.ui.drafts[GOAL_KEYS_ID]?.text ?? ''
  const isOut = outOn(GOAL_KEYS_ID) !== null
  const outClass = isOut ? ' out' : ''

  return (
    <div class="actions">
      <form
        class="goal-field"
        onSubmit={e => {
          e.preventDefault()
          const text = draft().trim()
          if (text && !isOut) pressRow({ action: 'type', id: GOAL_KEYS_ID, text }, 'key')
        }}
      >
        <TextField
          id={GOAL_KEYS_ID}
          value={draft()}
          hint={GOAL_FIELD.placeholder}
          onDraft={(text, isResized) =>
            dispatch([{ type: 'edit-draft', id: GOAL_KEYS_ID, text }], { isDrawn: isResized })
          }
        />
        <FieldKeys
          submit={
            <button type="submit" class={`${keyClass(FIELD_EMPHASIS.submit)}${outClass}`} disabled={isOut}>
              <span class="key-label">{goalSubmitLabel(page)}</span>
            </button>
          }
          leave={
            <button
              type="button"
              class={`${keyClass(FIELD_EMPHASIS.leave)}${outClass}`}
              disabled={isOut}
              onClick={() => dispatch([{ type: 'close-field', id: GOAL_KEYS_ID, isDiscard: false }])}
            >
              <span class="key-label">{ROW_COPY.cancel}</span>
            </button>
          }
        />
      </form>
    </div>
  )
}

/**
 * The goal's section, first on every page that is not empty: its heading row, the title, a rule and the goal's buttons at
 * the right edge, then the goal's text with its progress bar, or the line that says no goal is set. The summary and what
 * changed since the person left follow, then the steps left, each with its rows on the lines under it, and the fold of
 * finished ones. A met goal's heading hangs its ✓ in the mark column, and its lines start at the text column. While the
 * person types a goal, the field takes the text's place and the buttons leave the heading.
 * The buttons wrap under the rule, still at the right, when they do not fit beside the title.
 */
function GoalSection({ page, drawn }: { page: StatusPage; drawn: DrawnStatus }) {
  const g = page.goal
  const isTyping = tabState.ui.typing === GOAL_KEYS_ID
  const keys = goalKeyPlan(page)
  const text = g ? <h1>{g.text}</h1> : <p class="muted">{NO_GOAL_TEXT}</p>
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
        <span class={mark?.tone ? `goal-title tone-${mark.tone}` : 'goal-title'}>{g?.label ?? GOAL_HEADING}</span>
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
        {drawn.head.map(l => (
          <HeadLineView key={l.id} line={l} />
        ))}
        <GoalError />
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
