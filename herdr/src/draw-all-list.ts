import { NEEDS_YOU_NOW } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import { sessionsList, type SessionsList } from '../../core/view/sessions-list'
import type { AllFormOf } from './all-form'
import type { Block } from './blocks'
import { askGroupBlocks } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-cards'
import { drawScopedStatus } from './draw-scoped-tree'
import { isResumeResultDue } from './resume-all'

const stopIdsOf = ({ groups, blockedAgents }: SessionsList): string[] =>
  groups.flatMap(g => [
    ...g.rows.filter(r => !r.settled).map(scopedAskId),
    ...(g.id === NEEDS_YOU_NOW.id ? blockedAgents.map(a => a.id) : []),
  ])

const activeHeading = (count: number): Block => ({
  kind: 'heading',
  id: 'all-active',
  text: 'Active',
  count,
  mark: null,
  buttons: [],
  isLabel: true,
})

/** All as a list: a heading and rows for each group of asks, then the active sessions. */
export const listForm: AllFormOf = o => {
  const { view, resumeAll } = o
  const isResultDue = isResumeResultDue(resumeAll, o.clock)
  const list = sessionsList(view, o.shownOrder ?? [], o.isOpening, isResultDue)
  const stops = list.groups.find(g => g.id === API_ERROR_STOPS.id)?.rows ?? []
  const hasSeveralStops = stops.length > 1
  const { active, quiet, order } = list
  const stopIds = stopIdsOf(list)

  return {
    stopIds,
    firstRowId: stopIds[0] ?? null,
    quiet,
    order,
    draw: rows => {
      const now = list.blockedAgents.map(a => blockedAgentBlock(a, null, null, rows))
      const asks = askGroupBlocks(list.groups, rows, {
        now,
        ...(hasSeveralStops || isResultDue ? { resumeAll } : {}),
      })
      const sessions =
        active.length > 0
          ? [activeHeading(active.length), ...drawScopedStatus(view, false, { ...rows, section: active })]
          : []

      return { ...asks, blocks: [...asks.blocks, ...sessions] }
    },
  }
}
