import { sessionsPage } from '../../core/view/scoped-cards'
import { groupScopedAsks } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { AllFormOf } from './all-form'
import type { ListScreen } from './draw-all'
import { askGroupHeading } from './draw-ask-groups'
import { cardStopIds, firstCardRowId, sessionsPageBlocks } from './draw-cards'
import { rowFeedbackOf } from './draw-scoped-ask'
import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import type { RowClock } from './row-clock'

/**
 * The line above All's cards that resumes every stopped turn at once, or null. The rows it counts are in their cards. A
 * single stop has Resume on its own row, so the line shows for two or more, and while its press is out or its result shows.
 */
function resumeLineOf(view: ScopedView, draw: ResumeAllDraw | undefined, clock: RowClock) {
  const isResultDue = isResumeResultDue(draw, clock)
  const group = groupScopedAsks(view.asks, view.scope, isResultDue).find(g => g.id === API_ERROR_STOPS.id)
  if (!group) return null
  const heading = askGroupHeading(group, draw, clock)
  const isPressOut = heading.block.buttons.some(b => b.isOut)

  return group.rows.length > 1 || isPressOut || isResultDue ? heading : null
}

/**
 * The rows a card shows past its limit: one with an open reply, each an Undo opened again, and each whose last press
 * failed, so its error shows.
 */
function alwaysShownRows({
  view,
  typing,
  pressErrors = new Map(),
  broughtBack,
  lookup,
}: ListScreen): ReadonlySet<string> {
  const isFailed = (row: ScopedAskRow) =>
    rowFeedbackOf(scopedAskId(row), row.ask.id, lookup(row.sessionKey), pressErrors, undefined, row.ask.feedback)
      ?.tone === 'error'

  return new Set([...view.asks.filter(isFailed).map(scopedAskId), ...(broughtBack ?? []), ...(typing ? [typing] : [])])
}

/** All as a card for each session. */
export const cardsForm: AllFormOf = o => {
  const { cards, quiet, order } = sessionsPage(o.view, o.shownOrder ?? [], alwaysShownRows(o), o.isOpening)

  return {
    stopIds: cardStopIds(cards),
    firstRowId: firstCardRowId(cards),
    quiet,
    order,
    draw: rows => {
      const resumeLine = resumeLineOf(o.view, o.resumeAll, o.clock)

      return {
        blocks: [...(resumeLine ? [resumeLine.block] : []), ...sessionsPageBlocks(cards, rows)],
        resumeAll: resumeLine?.resumeAll,
      }
    },
  }
}
