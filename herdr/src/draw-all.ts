import type { ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import { PROJECTS_COPY, projectsPage } from '../../core/view/projects-page'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import type { ScopedAskRow, ScopedPrRow, ScopedView } from '../../core/view/scoped-view'
import type { Block } from './blocks'
import { askGroupHeading } from './draw-ask-groups'
import { moreFoldId, projectsItems } from './draw-projects'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { rowFeedbackOf } from './draw-scoped-ask'
import { prFeedbackOf } from './draw-scoped-rows'
import { degradedBanners, emptyTabBlock, onlyOfItsKind } from './draw-scoped-tree'
import { notTakingPressesBanners } from './draw-press-reading'
import { isResumeResultDue } from './resume-all'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** What a list of several sessions' rows draws from. */
export type ListScreen = {
  view: ScopedView
  selectedKey: string | null
  /** The session on the terminal the look follows. */
  followedKey?: SessionKey | null
  localResults?: ReadonlyMap<string, LocalResult>
  resumeAll?: ResumeAllDraw
  expandedFolds: ReadonlySet<string>
  /** The order the last draw showed, which this one keeps. */
  shownOrder?: ShownOrder
  isOpening?: boolean
  /** Whether a coordinator's page has a row of its own on the tab, which the cursor is on until the person moves it. */
  hasOwnRow?: boolean
  collapsedRows?: ReadonlySet<string>
  optionsShown?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  /** The rows an Undo opened again since the list came on screen. */
  broughtBack?: ReadonlySet<string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
}

/**
 * The line above the projects that resumes every stopped turn at once, or null. A single stop has Resume on its own row,
 * so the line shows for two or more, and while its press is out or its result shows.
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
 * The rows a goal shows past its limit: one with an open reply, each an Undo opened again, and each whose last press
 * failed or may be lost, so the person sees it.
 */
function alwaysShownRows({
  view,
  typing,
  pressErrors = new Map(),
  broughtBack,
  lookup,
}: ListScreen): ReadonlySet<string> {
  const mayBeLost = (row: ScopedAskRow) => {
    const line = rowFeedbackOf(
      scopedAskId(row),
      row.ask.id,
      lookup(row.sessionKey),
      pressErrors,
      undefined,
      row.ask.feedback,
    )
    return line?.tone === 'error' || line?.source?.is === 'unconfirmed'
  }

  const hasFailedPress = (row: ScopedPrRow) => prFeedbackOf(row, lookup, pressErrors)?.tone === 'error'

  return new Set([
    ...view.asks.filter(mayBeLost).map(scopedAskId),
    ...view.prs.filter(hasFailedPress).map(row => `scoped:${row.key}`),
    ...(broughtBack ?? []),
    ...(typing ? [typing] : []),
  ])
}

const mutedLine = (id: string, text: string): Block => ({
  kind: 'note',
  id,
  text,
  tone: 'muted',
  isHead: false,
  isAtEdge: true,
  isStrong: false,
  depth: 0,
})

export function drawAllScreen(o: ListScreen): ScopedDrawResult {
  const { view, selectedKey, expandedFolds, clock, lookup, resumeAll } = o
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]
  const { projects, unreadSessions, order } = projectsPage(view, o.shownOrder ?? [], {
    alwaysShown: alwaysShownRows(o),
    isMoreShown: key => expandedFolds.has(moreFoldId(key)),
    isOpening: o.isOpening,
  })

  if (projects.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const items = projectsItems(projects, expandedFolds)
  const isShown = items.some(i => i.stop !== null && i.id === selectedKey)
  const firstRow = items.find(i => i.stop === 'row')
  const effectiveSelected = isShown ? selectedKey : (firstRow?.id ?? null)
  const ui = {
    selectedKey: effectiveSelected,
    followedKey: o.followedKey ?? null,
    collapsedRows: o.collapsedRows ?? new Set<string>(),
    optionsShown: o.optionsShown ?? new Set<string>(),
    typing: o.typing ?? null,
    drafts: o.drafts,
    pressErrors: o.pressErrors ?? new Map<string, string>(),
    localResults: o.localResults ?? new Map<string, LocalResult>(),
  }
  const resumeLine = resumeLineOf(view, resumeAll, clock)
  const isAllClear = view.canSayNothingNeeded && !projects.some(p => p.isOpen)

  return {
    tabs: [],
    banners,
    blocks: [
      ...(resumeLine ? [resumeLine.block] : []),
      ...(isAllClear ? [mutedLine('all-clear', PROJECTS_COPY.clear)] : []),
      ...items.map(i => i.block({ ui, actions, replyTargets, lookup, clock })),
      ...(unreadSessions > 0 ? [mutedLine('all-reading', PROJECTS_COPY.reading(unreadSessions))] : []),
    ],
    actions,
    replyTargets,
    selectedKey: effectiveSelected,
    resumeAll: resumeLine?.resumeAll,
    order,
  }
}
