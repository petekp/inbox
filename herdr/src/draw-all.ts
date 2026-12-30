import type { ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import type { NamedBy } from '../../core/view/go-there'
import { firstWaiting } from '../../core/view/open-row'
import { PROJECTS_COPY } from '../../core/view/projects-page'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS, isApiErrorStop } from '../../core/view/scoped-resume'
import type { ScopedAskRow, ScopedPrRow, ScopedView } from '../../core/view/scoped-view'
import type { Block } from './blocks'
import { askGroupHeading } from './draw-ask-groups'
import { moreFoldId, projectsItems } from './draw-projects'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { rowFeedbackOf } from './draw-scoped-ask'
import { prFeedbackOf } from './draw-scoped-rows'
import { degradedBanners, emptyTabBlock, onlyOfItsKind, type PageBanner } from './draw-scoped-tree'
import { notTakingPressesBanners } from './draw-press-reading'
import { isResumeResultDue } from './resume-all'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'
import { scopedWaits } from './scoped-waits'
import { arrangedPage, closedElsewhere } from './still-all'
import type { StillInputs } from './still-list'

/** What a list of several sessions' rows draws from. */
export type ListScreen = Partial<StillInputs> & {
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
  /** That row when it opened by itself, and the one the last draw showed so, as `RowInputs` has them. */
  ownRow?: string | null
  heldOwnRow?: string | null
  collapsedRows?: ReadonlySet<string>
  optionsShown?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  /** The rows an Undo opened again since the list came on screen. */
  broughtBack?: ReadonlySet<string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
  sessions?: ReadonlyMap<SessionKey, RowSession>
  /** Finds the session an ask sends the person to. */
  namedBy?: NamedBy
}

/**
 * The line above the projects that resumes every stopped turn at once, or null. A single stop has Resume on its own row,
 * so the line shows for two or more, and while its press is out or its result shows. It resumes the stops of `view`, the
 * page as it is drawn, that `live` still has. While none can resume, its button stays with nothing to press.
 */
function resumeLineOf(view: ScopedView, live: ScopedView, draw: ResumeAllDraw | undefined, clock: RowClock) {
  const isResultDue = isResumeResultDue(draw, clock)
  const group = groupScopedAsks(view.asks, view.scope, isResultDue).find(g => g.id === API_ERROR_STOPS.id)
  if (!group) return null
  const shown = new Set(group.rows.map(scopedAskId))
  const stops = live.asks.filter(row => isApiErrorStop(row) && shown.has(scopedAskId(row)))
  const heading = askGroupHeading(group, draw, clock, stops)
  if (heading.block.buttons.length === 0 && !heading.block.result) {
    const { block } = askGroupHeading(group, draw, clock)
    heading.block = { ...block, buttons: block.buttons.map(b => ({ ...b, isOut: true })) }
  }
  const isPressOut = heading.block.buttons.some(b => b.isOut)

  return group.rows.length > 1 || isPressOut || isResultDue ? heading : null
}

/**
 * The rows a goal shows past its limit: one with an open reply, each an Undo opened again, and each whose last press
 * failed or may be lost, so the person sees it.
 */
function alwaysShownRows(
  view: ScopedView,
  { typing, pressErrors = new Map(), broughtBack, lookup }: ListScreen,
): ReadonlySet<string> {
  const mayBeLost = (row: ScopedAskRow) => {
    const line = rowFeedbackOf(
      scopedAskId(row),
      row.ask.id,
      lookup(row.sessionKey),
      pressErrors,
      undefined,
      row.ask.feedback,
    )
    return line?.tone === 'error' || line?.above !== undefined || line?.source?.is === 'unconfirmed'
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

/** A line that says nothing for now, at the height it had. */
const NO_WORDS = String.fromCharCode(0xa0)

/** All before its first page, while its sessions are read. */
const readingScreen = (unreadSessions: number): ScopedDrawResult => ({
  tabs: [],
  banners: [],
  blocks: [mutedLine('all-reading', PROJECTS_COPY.readingFirst(unreadSessions))],
  actions: new Map(),
  replyTargets: new Map(),
  selectedKey: null,
  isReading: true,
})

export function drawAllScreen(o: ListScreen): ScopedDrawResult {
  const { view: live, selectedKey, expandedFolds, clock, lookup, resumeAll, still = null, firstReadsUntil = null } = o
  const isWaitingForReads =
    live.unreadSessions > 0 && firstReadsUntil !== null && clock.of(now => now < firstReadsUntil)
  if (isWaitingForReads) return readingScreen(live.unreadSessions)
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const bannersOf = (view: ScopedView): PageBanner[] => [
    ...degradedBanners(view),
    ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind),
  ]
  const page = arrangedPage({
    live,
    sessions: o.sessions ?? new Map(),
    lookup,
    still,
    pressed: o.pressedRows ?? new Map(),
    order: o.shownOrder ?? [],
    isOpening: o.isOpening === true,
    placing: o.placing ?? null,
    isMoreShown: key => expandedFolds.has(moreFoldId(key)),
    alwaysShown: view => alwaysShownRows(view, o),
    bannersOf,
  })
  const { view, projects, order, newRows, closed } = page
  const { banners } = page.still
  const kept = { still: page.still, pressedRows: page.pressed, newRows }

  if (projects.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [], ...kept }
  }

  const items = projectsItems(projects, expandedFolds)
  const isShown = items.some(i => i.stop !== null && i.id === selectedKey)
  const rowIds = items.flatMap(i => (i.stop === 'row' ? [i.id] : []))
  const effectiveSelected = isShown ? selectedKey : firstWaiting(scopedWaits(rowIds, { ...o, view }))
  const ui = {
    selectedKey: effectiveSelected,
    followedKey: o.followedKey ?? null,
    collapsedRows: o.collapsedRows ?? new Set<string>(),
    optionsShown: o.optionsShown ?? new Set<string>(),
    typing: o.typing ?? null,
    drafts: o.drafts,
    pressErrors: o.pressErrors ?? new Map<string, string>(),
    localResults: o.localResults ?? new Map<string, LocalResult>(),
    namedBy: o.namedBy,
  }
  const resumeLine = resumeLineOf(view, live, resumeAll, clock)
  const isAllClear = view.canSayNothingNeeded && !projects.some(p => p.isOpen)
  const isStillClear = live.canSayNothingNeeded && newRows === null
  const { unreadSessions } = live
  const readingLine = unreadSessions > 0 ? PROJECTS_COPY.reading(unreadSessions) : NO_WORDS

  return {
    tabs: [],
    banners,
    blocks: [
      ...(resumeLine ? [resumeLine.block] : []),
      ...(isAllClear ? [mutedLine('all-clear', isStillClear ? PROJECTS_COPY.clear : NO_WORDS)] : []),
      ...items.map(i => {
        const block = i.block({ ui, actions, replyTargets, lookup: page.lookupFor(i.id), clock })
        if (!closed.has(i.id)) return block
        const target = replyTargets.get(i.id)
        if (target) replyTargets.set(i.id, { ...target, isClosed: true })
        return closedElsewhere(block, Boolean(o.drafts?.get(i.id)?.trim()))
      }),
      ...(view.unreadSessions > 0 ? [mutedLine('all-reading', readingLine)] : []),
    ],
    actions,
    replyTargets,
    selectedKey: effectiveSelected,
    resumeAll: resumeLine?.resumeAll,
    order,
    ...kept,
  }
}
