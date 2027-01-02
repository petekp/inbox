import type { ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import type { NamedBy } from '../../core/view/go-there'
import { nextInRun } from '../../core/view/open-row'
import { PROJECTS_COPY, type Project, type ProjectRow } from '../../core/view/projects-page'
import { scopedNothingText } from '../../core/view/scoped-nothing'
import { isOpenRow, type ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks } from '../../core/view/scoped-groups'
import { isScopedRowId, scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS, isApiErrorStop } from '../../core/view/scoped-resume'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import { askGroupHeading } from './draw-ask-groups'
import { moreFoldId, mutedLine, projectsItems } from './draw-projects'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { rowFeedbackOf } from './draw-scoped-ask'
import { degradedBanners, emptyAsksBlock, onlyOfItsKind, type PageBanner } from './draw-scoped-tree'
import { besideLines, isOnLine, unsentBlocks } from './draw-unsent'
import { notTakingPressesBanners } from './draw-press-reading'
import { isResumeResultDue } from './resume-all'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'
import { scopedWaits } from './scoped-waits'
import { arrangedPage, closedElsewhere, isReached } from './still-all'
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
  passing?: string | null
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

  return new Set([...view.asks.filter(mayBeLost).map(scopedAskId), ...(broughtBack ?? []), ...(typing ? [typing] : [])])
}

/** Whether the person put off the row the cursor is on, so the next one opens. */
export const isPassed = ({
  passing = null,
  selectedKey,
  collapsedRows,
}: Pick<ListScreen, 'passing' | 'selectedKey' | 'collapsedRows'>): boolean =>
  passing !== null && passing === selectedKey && collapsedRows?.has(passing) === true

/** Whether the cursor can be on `id` among `items`. */
const hasStop = (items: ReturnType<typeof projectsItems>, id: string | null): boolean =>
  items.some(i => i.stop !== null && i.id === id)

/**
 * The row All opens, or null while the cursor is on one of its lines. The selected row stays open while it is there. Once
 * a press settled it or the person put it off, the next one opens, and after the last one the run goes on from the top,
 * to those the person skipped. It passes over a row they folded or responded to, one that closed elsewhere, and one
 * whose session can't be reached.
 */
function rowToOpen(view: ScopedView, projects: readonly Project[], o: ListScreen): string | null {
  const { selectedKey, lookup, shownOrder = [], expandedFolds } = o
  const mayBeOnLine = selectedKey !== null && !isScopedRowId(selectedKey)
  if (mayBeOnLine && hasStop(projectsItems(projects, expandedFolds), selectedKey)) return null
  const rows = projects.flatMap(p => p.goals.flatMap(g => [...g.rows, ...g.more]))
  const at = rows.findIndex(r => r.id === selectedKey)
  const selected = rows[at]
  if (selected && isOpenRow(selected) && !isPassed(o)) return selected.id
  const stillAsked = new Set(o.view.asks.map(scopedAskId))
  const waits = scopedWaits(
    rows.map(r => r.id),
    { ...o, view },
  )
  const canOpen = (r: ProjectRow) =>
    r.is === 'agent' || (isOpenRow(r) && stillAsked.has(r.id) && isReached(lookup(r.row.sessionKey)))
  const open = new Set(rows.filter(canOpen).map(r => r.id))
  const lastPlace = shownOrder.findIndex(place => place.id === selectedKey)
  const before = new Set(shownOrder.slice(0, Math.max(0, lastPlace)).map(place => place.id))
  const index = selected ? at : rows.filter(r => before.has(r.id)).length

  const next = nextInRun(
    waits.map(w => ({ ...w, isWaiting: open.has(w.id) })),
    index,
  )

  return next ?? (selected && isOpenRow(selected) ? selected.id : null)
}

/** A line that says nothing for now, at the height it had. */
const NO_WORDS = String.fromCharCode(0xa0)

/** All before its first page, while its sessions are read. */
const readingScreen = (unreadSessions: number): ScopedDrawResult => ({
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
    pick: (view, projects) => rowToOpen(view, projects, o),
    bannersOf,
  })
  const { view, projects, order, banners, newRows, closed } = page
  const kept = { still: page.still, pressedRows: page.pressed, newRows }

  if (projects.length === 0) {
    const empty = emptyAsksBlock(view, clock.now())
    return { banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [], ...kept }
  }

  const items = projectsItems(projects, expandedFolds)
  const hasNothingLine = scopedNothingText(view, PROJECTS_COPY.clear) !== null && !projects.some(p => p.isOpen)
  const unsentLines = hasNothingLine ? unsentBlocks(live, selectedKey) : []
  const isShown = !isPassed(o) && (isOnLine(unsentLines, selectedKey) || hasStop(items, selectedKey))
  const effectiveSelected = isShown ? selectedKey : page.pickedId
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
  const nothingText = newRows === null ? scopedNothingText(live, PROJECTS_COPY.clear) : null
  const { unreadSessions } = live
  const readingLine = unreadSessions > 0 ? PROJECTS_COPY.reading(unreadSessions) : NO_WORDS
  const projectBlocks = items.map(i => {
    const block = i.block({ ui, actions, replyTargets, lookup: page.lookupFor(i.id), clock })
    if (!closed.has(i.id)) return block
    const target = replyTargets.get(i.id)
    if (target) replyTargets.set(i.id, { ...target, isClosed: true })
    return closedElsewhere(block, Boolean(o.drafts?.get(i.id)?.trim()))
  })
  const nothingLines =
    unsentLines.length > 0
      ? besideLines(unsentLines, projectBlocks, effectiveSelected)
      : [mutedLine('all-clear', nothingText ?? NO_WORDS)]

  return {
    banners,
    blocks: [
      ...(resumeLine ? [resumeLine.block] : []),
      ...(hasNothingLine ? nothingLines : []),
      ...projectBlocks,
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
