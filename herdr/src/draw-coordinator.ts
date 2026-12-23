import type { SessionKey } from '../../core/domain/session-tree'
import {
  RUN_SESSIONS_TITLE,
  coordinatorPage,
  helperSessions,
  prSessionNames,
  scopedFindingId,
  withoutLooseHelpers,
  type RunSession,
} from '../../core/view/coordinator-page'
import { prMarkId } from '../../core/view/pr-rows'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { scopedRowSource } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { LiveTerminal, ScopedAskRow, ScopedFindingRow } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import type { Child, FoldKind } from '../../types'
import type { Block, StatusLine } from './blocks'
import type { Message } from './screen'
import type { ListScreen } from './draw-all'
import { withBlockedAgents } from './draw-cards'
import { notTakingPressesBanners } from './draw-press-reading'
import { addReplyTarget, drawScopedScreen, type ScopedDrawResult } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import { findingRowBlock, prRowBlock, type PageRows } from './draw-scoped-rows'
import { bannerBlocks, degradedBanners, onlyOfItsKind } from './draw-scoped-tree'
import { isResumeResultDue } from './resume-all'
import { ASK_GROUPS, FIND_GROUPS, groupHeading } from './row-groups'

/** What the sessions under a coordinator add to each tab of its page, drawn. */
export type CoordinatorRows = {
  /** The sessions that can't be read or take no presses, which every tab says at its top. */
  notices: Block[]
  /** The row the cursor is on, or null. While it is on one, none of the coordinator's own rows is open. */
  selectedKey: string | null
  /** When each row of the tab arrived, which its age counts from. */
  times: number[]
  /** The rows of Asks, and those of Finds. */
  rowIdsByTab: string[][]
  /** Every block and button here, so a press on one goes to these rows' list and not to the coordinator's page. */
  ids: ReadonlySet<string>
  /** What leads Asks: the stopped turns, the open dialogs and the helpers that wait in their own terminal. */
  top: Block[]
  /** The rows of each group of Asks and Finds, on the tab that shows them. */
  groups: Partial<Record<FoldKind, Block[]>>
  /**
   * Every PR of the group by its lowercase ref, with the sessions under the coordinator that have it. Only the PRs tab
   * draws a `block`.
   */
  prs: { ref: string; names: string[]; needsYou: boolean; block: Block | null }[]
  sessions: RunSession[]
  counts: { needsYou: number; findings: number }
  unreadSessions: number
  /** Whether a session can't be read, so an empty tab can't say that nothing is needed. */
  isMissingSome: boolean
  /** The coordinator's machine and the terminals Herdr lists, which say which session a helper in its Status is. */
  host: string
  terminals: readonly LiveTerminal[]
  order: ShownOrder
}

/** The ids a press on `block` can name: its own, and those of its buttons and its field's. */
const idsIn = (block: Block): string[] => [
  block.id,
  ...('buttons' in block ? (block.buttons ?? []) : []).map(b => b.id),
  ...(block.kind === 'row' ? (block.field?.buttons ?? []) : []).map(b => b.id),
]

/** The rows of the sessions coordinator `rootKey` runs, for `tab` of its page to draw among its own. */
export function drawCoordinatorRows(o: ListScreen, rootKey: SessionKey, tab: ShownTab): ScopedDrawResult {
  const { view, selectedKey, clock, lookup, localResults, resumeAll } = o
  const page = coordinatorPage(view, rootKey, o.shownOrder ?? [])
  const actions: ScopedDrawResult['actions'] = new Map()
  const replyTargets: ScopedDrawResult['replyTargets'] = new Map()
  const rowIdsByTab = [
    [...page.stops, ...page.questions, ...page.tasks].map(scopedAskId),
    [...page.issues, ...page.opportunities].map(scopedFindingId),
  ]
  const isShown = selectedKey !== null && rowIdsByTab.flat().includes(selectedKey)
  const selected = isShown ? selectedKey : null
  const ui: PageRows['ui'] = {
    selectedKey: selected,
    followedKey: o.followedKey ?? null,
    collapsedRows: o.collapsedRows ?? new Set(),
    typing: o.typing ?? null,
    drafts: o.drafts,
    pressErrors: o.pressErrors ?? new Map(),
  }
  const rows: PageRows = { ui, actions, replyTargets, lookup, clock }
  const here = { id: rootKey, title: '' }
  const askBlock = (row: ScopedAskRow): Block => {
    const entry = lookup(row.sessionKey)
    addReplyTarget(replyTargets, row, entry)
    const source = scopedRowSource(row, here)
    return askRowBlock(row, {
      ui,
      isSelected: scopedAskId(row) === selected,
      actions,
      entry,
      opens: row.sessionKey,
      age: clock.ageOf(row.ask.at),
      ...(source ? { source } : {}),
      context: row.goal,
    })
  }
  const findingBlock = (row: ScopedFindingRow): Block =>
    findingRowBlock(row, rows, {
      isSelected: scopedFindingId(row) === selected,
      source: scopedRowSource(row, here),
      opens: row.sessionKey,
      isUnderKind: true,
    })
  const areStopsShown = page.stops.length > 0 || isResumeResultDue(resumeAll, clock)
  const stops = areStopsShown
    ? drawScopedScreen({
        ...ui,
        view: { ...view, asks: page.stops },
        apiErrorStops: page.apiErrorStops,
        tab: 'needsYou',
        clock,
        lookup,
        section: { actions, replyTargets },
        resumeAll,
        localResults,
      })
    : null
  const sources = view.degradedSources.filter(d => d.affectedSessionKeys.some(key => key !== rootKey))
  const runNodes = view.status.nodes.flatMap(n => n.children)
  const banners = [
    ...degradedBanners({ ...view, degradedSources: sources }),
    ...notTakingPressesBanners(runNodes, lookup).map(onlyOfItsKind),
  ]
  const top = withBlockedAgents(stops?.blocks ?? [], page.blockedAgents)
  const groups: CoordinatorRows['groups'] = {
    ...(tab === 'needsYou' && { question: page.questions.map(askBlock), task: page.tasks.map(askBlock) }),
    ...(tab === 'findings' && {
      issue: page.issues.map(findingBlock),
      opportunity: page.opportunities.map(findingBlock),
    }),
  }
  const prs = page.prs.flatMap(row => {
    const names = prSessionNames(row, rootKey)
    if (names.length === 0) return []
    const block = tab === 'prs' ? prRowBlock(row, rows, localResults, names) : null
    return [{ ref: row.pr.ref.toLowerCase(), names, needsYou: row.pr.needsYou === true, block }]
  })
  const blocks = [...top, ...Object.values(groups).flat(), ...prs.flatMap(pr => pr.block ?? [])]
  const under: CoordinatorRows = {
    selectedKey: selected,
    times: [
      ...(tab === 'needsYou' ? [...page.stops, ...page.questions, ...page.tasks].map(r => r.ask.at) : []),
      ...(tab === 'findings' ? [...page.issues, ...page.opportunities].map(r => r.finding.at) : []),
    ],
    rowIdsByTab,
    ids: new Set(blocks.flatMap(idsIn)),
    notices: bannerBlocks(banners),
    top,
    groups,
    prs,
    sessions: page.sessions,
    counts: page.counts,
    unreadSessions: page.unreadSessions,
    isMissingSome: sources.length > 0,
    host: view.status.nodes[0]?.host ?? '',
    terminals: view.terminals,
    order: page.order,
  }

  return {
    tabs: [],
    banners,
    blocks,
    actions,
    replyTargets,
    selectedKey: selected,
    resumeAll: stops?.resumeAll,
    under,
  }
}

/** The PRs the page lists after the coordinator's own, which draw in full whichever other session has them too. */
export function runPrs(under: CoordinatorRows | null, ownRefs: readonly string[]): CoordinatorRows['prs'] {
  const own = new Set(ownRefs.map(ref => ref.toLowerCase()))

  return under?.prs.filter(pr => !own.has(pr.ref)) ?? []
}

/** The coordinator's own PRs in `blocks`, each naming the sessions it runs that have the PR too. */
export function withPrSessions(blocks: Block[], under: CoordinatorRows | null, ownRefs: readonly string[]): Block[] {
  const named = new Map(
    ownRefs.map(ref => [prMarkId(ref), under?.prs.find(pr => pr.ref === ref.toLowerCase())?.names ?? []]),
  )

  return blocks.map(b => {
    const names = b.kind === 'pr' ? (named.get(b.id) ?? []) : []
    return b.kind === 'pr' && names.length > 0 ? { ...b, unlisted: [...b.unlisted, `Also in ${names.join(', ')}`] } : b
  })
}

const noteOf = ({ isEnded, unread }: RunSession) => unread ?? (isEnded ? 'ended' : null)

/** A session the coordinator runs, by its name alone. A coordinator's tile is filled or outlined as its card on All is. */
function sessionLine(s: RunSession): StatusLine {
  const note = noteOf(s)
  const isClear = !s.isWaiting && s.unread === null

  return {
    kind: 'status',
    id: `run ${s.sessionKey}`,
    depth: 0,
    mark: s.mark,
    ...(s.isCoordinator ? { tile: isClear ? 'clear' : 'filled' } : {}),
    name: s.name,
    isBold: false,
    nameLevel: s.isEnded ? 'muted' : 'supporting',
    stall: note === null ? null : { text: note, tone: 'muted' },
    under: [],
    buttons: [],
    opens: s.sessionKey,
  }
}

/** `view` with the helpers left out of its Status that serve no work there and have a line among the sessions it runs. */
export function withoutListedHelpers(
  view: SessionView,
  children: readonly Child[],
  { sessions, host, terminals }: CoordinatorRows,
): SessionView {
  const run = new Set(sessions.map(s => s.sessionKey))
  const helpers = [...helperSessions(children, host, terminals)]
  const listed = new Set(helpers.flatMap(([id, key]) => (run.has(key) ? [id] : [])))

  return { ...view, statusPage: withoutLooseHelpers(view.statusPage, listed) }
}

/** Which row of a drawn Status shows each session the coordinator runs, by the row's id. */
function sessionsInStatus(
  blocks: readonly Block[],
  view: SessionView,
  children: readonly Child[],
  { sessions, host, terminals }: CoordinatorRows,
): ReadonlyMap<string, RunSession> {
  const drawn = new Map(blocks.map(b => [b.id, b]))
  const placeOf = new Map(
    (view.statusPage.goal?.milestones ?? []).flatMap(m => (m.subject ? [[m.subject.id, m.id]] : [])),
  )
  const helpers = helperSessions(children, host, terminals)

  return new Map(
    children.flatMap((child): [string, RunSession][] => {
      const session = sessions.find(s => s.sessionKey === helpers.get(child.id))
      if (session === undefined) return []
      if (drawn.has(child.id)) return [[child.id, session]]
      const subject = child.subjectId === null ? undefined : drawn.get(placeOf.get(child.subjectId) ?? child.subjectId)
      const isAlone = children.filter(c => c.subjectId === child.subjectId).length === 1
      const isSubjectItsRow = isAlone && subject?.kind === 'status' && subject.fold === undefined
      return isSubjectItsRow ? [[subject.id, session]] : []
    }),
  )
}

/**
 * A coordinator's Status with the sessions it runs at its end. A helper the Status lists under a piece of work opens its
 * page from that row, and the list at the end leaves it out, so each session shows once.
 */
export function withRunSessions(
  blocks: readonly Block[],
  view: SessionView | null,
  children: readonly Child[],
  under: CoordinatorRows,
): Block[] {
  const listed = view === null ? new Map<string, RunSession>() : sessionsInStatus(blocks, view, children, under)
  const linked = blocks.map((b): Block => {
    const session = listed.get(b.id)
    if (session === undefined || b.kind !== 'status') return b
    const note = noteOf(session)
    const isMarkedWaiting = b.mark?.tone === 'needsYou'
    return {
      ...b,
      opens: session.sessionKey,
      mark: session.isWaiting && !isMarkedWaiting ? session.mark : b.mark,
      stall: b.stall ?? (note === null ? null : { text: note, tone: 'muted' }),
    }
  })
  const shown = new Set([...listed.values()].map(s => s.sessionKey))
  const others = under.sessions.filter(s => !shown.has(s.sessionKey))
  if (others.length === 0) return linked

  return [
    ...linked,
    { kind: 'gap', id: 'gap run sessions' },
    { kind: 'rule', id: 'run sessions', text: RUN_SESSIONS_TITLE },
    ...others.map(sessionLine),
  ]
}

const lineOf = (id: string, text: string, isStrong: boolean): Block => ({
  kind: 'note',
  id,
  text,
  tone: isStrong ? null : 'muted',
  isHead: false,
  isAtEdge: true,
  isStrong,
  depth: 0,
})

/**
 * The page of a coordinator whose own inbox can't show, as while it is read or once its file is damaged: `message`,
 * which says why, then what the sessions it runs have on `tab`.
 */
export function messagePageBlocks(message: Message, under: CoordinatorRows, tab: ShownTab): Block[] {
  const said = [
    lineOf('message title', message.title, true),
    ...(message.hint === null ? [] : [lineOf('message hint', message.hint, false)]),
    ...under.notices,
  ]
  if (tab === 'overview') return withRunSessions(said, null, [], under)
  if (tab === 'prs')
    return [
      ...said,
      ...under.prs.flatMap(({ ref, block }, n): Block[] => [
        ...(n > 0 ? [{ kind: 'rule', id: `rule ${ref}`, text: null } as const] : []),
        ...(block ? [block] : []),
      ]),
    ]
  const groups = (tab === 'needsYou' ? ASK_GROUPS : FIND_GROUPS).flatMap(g => {
    const rows = under.groups[g.kind] ?? []
    return rows.length === 0 ? [] : [groupHeading(g, rows.length), ...rows]
  })

  return [...said, ...(tab === 'needsYou' ? under.top : []), ...groups]
}
