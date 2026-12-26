import { FoldedRows } from './tab-work-fold-steps'
import { GOAL_FIELD, GOAL_KEYS_ID, goalKeyPlan, goalSubmitLabel } from '../../core/view/status-keys'
import { GOAL_HEADING, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { ROW_COPY } from '../../core/view/rows'
import type { StatusKey } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import { emptyTab } from '../../core/view/empty-tab'
import { padsWithoutLeaving } from '../../core/view/leave-hold'
import type { TabView as View } from './core'
import { tabState } from './tab-state'
import { dispatch, errorOf, pressRow } from './tab-ui'
import { outOn } from './tab-press'
import { FieldKeys, keyClass, TextField } from './row-actions'
import { FIELD_EMPHASIS } from '../../core/view/field-buttons'
import { levelClass, WasText } from './tab-status-name'
import { markClassOf, MarkGlyph, EmptyState } from './tab-parts'
import { GOAL_WAS_LINE, goalHeadMotion, goalLineMotion, statusRowMotion } from './tab-status-steps'
import { connectorMotion, isLeavingLine, lineMotion, rowsUnder } from './tab-line-steps'
import type { DrawnStatus } from './tab-status-steps'
import { firstRowPad, Keys, rowPads, StatusLine } from './tab-status-line'
import { statusRowPads } from '../../core/view/status-gaps'
import { ProgressBar } from './tab-goal-bar'
import { milestoneGroups, MilestoneList, MilestonesLine, padBelowStaying } from './tab-status-milestones'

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
 * the right edge, then the goal's text with its progress bar and its Now and Prev lines, or the line that says no goal is set, then
 * the milestones, each with its rows on the lines under it. A met goal's heading hangs its ✓ in the mark column, its
 * lines start at the text column, and one line names its milestones once they are done. While the person types a
 * goal, the field takes the text's place and the buttons leave the heading.
 * The buttons wrap under the rule, still at the right, when they do not fit beside the title.
 */
function GoalSection({
  page,
  bar,
  head,
  milestonesLine,
  lines,
  later,
}: {
  page: StatusPage
  bar: DrawnStatus['bar']
  head: DrawnStatus['head']
  milestonesLine: DrawnStatus['milestonesLine']
  lines: DrawnStatus['goal']
  later: DrawnStatus['later']
}) {
  const g = page.goal
  const isTyping = tabState.ui.typing === GOAL_KEYS_ID
  const keys = goalKeyPlan(page)
  const text = g ? <h1>{g.text}</h1> : <p class="muted">{NO_GOAL_TEXT}</p>
  const mark = g?.mark ?? null
  const milestoneLines = milestoneGroups(lines)
  const last = milestoneLines.at(-1)
  const sectionStyle = last ? { '--last-row-pad': `${padBelowStaying(last)}px` } : {}
  const isEveryMilestoneLeaving = connectorMotion(milestoneLines.map(l => goalLineMotion(l.m.id))) === 'leaving'

  return (
    <section style={sectionStyle} {...(isEveryMilestoneLeaving ? { 'data-step': 'leaving' } : {})}>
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
        {bar.map(l => (
          <ProgressBar key={l.id} {...l} />
        ))}
        {head.map(l => (
          <p key={l.id} class={levelClass(l.level ?? 'muted')} {...lineMotion(goalHeadMotion(l.id))}>
            {l.id === GOAL_WAS_LINE ? <WasText was={l.text} /> : l.text}
          </p>
        ))}
        <GoalError />
      </div>
      {milestonesLine.map(l => (
        <MilestonesLine key={l.id} line={l} />
      ))}
      {lines.length > 0 ? <MilestoneList lines={lines} later={later} /> : null}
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
  // The list after a goal draws no line between sections: its heading's own rule sets it apart while the goal shows
  // milestones or the list starts with one, and nothing does while the goal shows none.
  const isUnruledAfterGoal = page.goal !== null || page.rows[0]?.kind === 'part'
  const isLeaving = isLeavingLine(statusRowMotion)
  const padsPt = padsWithoutLeaving(drawn.rows, isLeaving, statusRowPads)
  const pads = rowPads(drawn.rows, padsPt, isLeaving)
  const firstPad = firstRowPad(drawn.rows, padsPt, isLeaving)
  const listStyle = firstPad > 0 ? { '--first-row-pad': `${firstPad}px` } : {}

  return (
    <FoldedRows.Provider value={drawn.folded}>
      <main class="status-page">
        <GoalSection
          page={page}
          bar={drawn.bar}
          head={drawn.head}
          milestonesLine={drawn.milestonesLine}
          lines={drawn.goal}
          later={drawn.later}
        />
        {drawn.rows.length > 0 ? (
          <section class={isUnruledAfterGoal ? 'unruled' : undefined} style={listStyle}>
            <div class="list">
              {drawn.rows.map((r, n) => (
                <StatusLine
                  key={r.id}
                  row={r}
                  motion={statusRowMotion(r.id)}
                  under={rowsUnder(drawn.rows, n, statusRowMotion)}
                  pad={pads[n]}
                  isAboveFold={drawn.rows[n + 1]?.kind === 'work-fold'}
                />
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </FoldedRows.Provider>
  )
}
