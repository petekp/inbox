import type { SessionKey } from '../../core/domain/session-tree'
import {
  coordinatorPage,
  prSessionNames,
  scopedFindingId,
  type CoordinatorPage,
} from '../../core/view/coordinator-page'
import { summaryAgeAt } from '../../core/view/feedback'
import { firstWaiting } from '../../core/view/open-row'
import { prMarkId } from '../../core/view/pr-rows'
import { NEEDS_YOU_NOW } from '../../core/view/scoped-groups'
import { sessionGaps, type SessionGaps } from '../../core/view/scoped-nothing'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { LiveTerminal, ScopedAskRow, ScopedFindingRow } from '../../core/view/scoped-view'
import { coordinatorSteps, type SessionView } from '../../core/view/session-view'
import { teamParts, type StepsHolds, type StepsPage } from '../../core/view/steps-left'
import { teamOf, type StepsTeam } from '../../core/view/steps-team'
import type { ShownTab } from '../../core/view/tabs'
import type { Child, Session } from '../../types'
import type { Block } from './blocks'
import type { Message } from './screen'
import type { ListScreen } from './draw-all'
import { blockedAgentBlock } from './draw-blocked-agent'
import { notTakingPressesBanners } from './draw-press-reading'
import { addReplyTarget } from './draw-ask-groups'
import { drawStopGroups, type ScopedDrawResult } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import { findingRowBlock, prRowBlock, type PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import { bannerBlocks, degradedBanners, onlyOfItsKind } from './draw-scoped-tree'
import { partBlocks } from './draw-steps'
import type { KeepSteps } from './kept-steps'
import { ASK_GROUPS, FIND_GROUPS, groupHeading, openCount } from './row-groups'
import type { GroupKind } from './row-groups'
import { scopedWaits } from './scoped-waits'

type StepsSource = { view: SessionView; session: Session; now: number; keepSteps?: KeepSteps | null }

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
  groups: Partial<Record<GroupKind, Block[]>>
  /**
   * Every PR of the group by its lowercase ref, with the sessions under the coordinator that have it. Only the PRs tab
   * draws a `block`.
   */
  prs: { ref: string; names: string[]; needsYou: boolean; block: Block | null }[]
  page: CoordinatorPage
  /** Whether a session can't be read, so an empty tab can't say that nothing is needed. */
  isMissingSome: boolean
  /** What those sessions leave unlisted on an empty tab. */
  gaps: SessionGaps
  /** What an empty Asks draws in place of its text: a line for each session that holds a message. */
  unsentLines: Block[]
  /** The coordinator's machine and the terminals Herdr lists, which say which session a helper in its Status is. */
  host: string
  terminals: readonly LiveTerminal[]
}

/** The ids a press on `block` can name: its own, and those of its buttons and its field's. */
export const idsIn = (block: Block): string[] => [
  block.id,
  ...('buttons' in block ? (block.buttons ?? []) : []).map(b => b.id),
  ...(block.kind === 'row' ? (block.field?.buttons ?? []) : []).map(b => b.id),
]

/** The stopped turns and open dialogs in `blocks`, then `agents`, under one title that counts both. */
function withBlockedAgents(blocks: Block[], agents: Block[]): Block[] {
  if (agents.length === 0) return blocks
  const title = `scoped-group-${NEEDS_YOU_NOW.id}`
  if (blocks.some(b => b.id === title)) {
    const counted = blocks.map(b =>
      b.kind === 'heading' && b.id === title ? { ...b, count: (b.count ?? 0) + agents.length } : b,
    )
    return [...counted, ...agents]
  }
  const heading: Block = {
    kind: 'heading',
    id: title,
    text: NEEDS_YOU_NOW.title,
    count: agents.length,
    mark: null,
    buttons: [],
    isLabel: false,
  }

  return [...blocks, heading, ...agents]
}

/** `rows` without those a press settled, which take no cursor and show no age. */
const openRows = <T extends ScopedAskRow | ScopedFindingRow>(rows: readonly T[]): T[] => rows.filter(r => !r.settled)

/** The rows of the sessions coordinator `rootKey` runs, for `tab` of its page to draw among its own. */
export function drawCoordinatorRows(o: ListScreen, rootKey: SessionKey, tab: ShownTab): ScopedDrawResult {
  const { view, selectedKey, clock, lookup, resumeAll } = o
  const page = coordinatorPage(view, rootKey, o.shownOrder ?? [], o.isOpening)
  const actions: ScopedDrawResult['actions'] = new Map()
  const replyTargets: ScopedDrawResult['replyTargets'] = new Map()
  const rowIdsByTab = [
    [
      ...page.stops.map(scopedAskId),
      ...page.blockedAgents.map(a => a.id),
      ...openRows([...page.questions, ...page.tasks, ...page.prAsks]).map(scopedAskId),
    ],
    openRows([...page.issues, ...page.opportunities]).map(scopedFindingId),
  ]
  const isShown = selectedKey !== null && rowIdsByTab.flat().includes(selectedKey)
  const tabRowIds = (tab === 'needsYou' ? rowIdsByTab[0] : tab === 'findings' ? rowIdsByTab[1] : undefined) ?? []
  const { ownRow = null } = o
  const isHeldOpen = !o.isOpening && ownRow === o.heldOwnRow
  const yieldsToLeads = ownRow !== null && !page.ownLeads.has(ownRow) && !isHeldOpen
  const mayOpen = !o.hasOwnRow ? undefined : yieldsToLeads ? page.leads : new Set<string>()
  const selected = isShown ? selectedKey : firstWaiting(scopedWaits(tabRowIds, o), mayOpen)
  const ui: PageRows['ui'] = {
    selectedKey: selected,
    collapsedRows: o.collapsedRows ?? new Set(),
    optionsShown: o.optionsShown ?? new Set(),
    typing: o.typing ?? null,
    drafts: o.drafts,
    pressErrors: o.pressErrors ?? new Map(),
    localResults: o.localResults ?? new Map(),
    namedBy: o.namedBy,
  }
  const rows: PageRows = { ui, actions, replyTargets, lookup, clock }
  const askBlock = (row: ScopedAskRow): Block => {
    if (row.settled) return scopedSettledBlock(row, row.settled, rows)
    const entry = lookup(row.sessionKey)
    addReplyTarget(replyTargets, row, entry)
    return askRowBlock(row, {
      ui,
      isSelected: scopedAskId(row) === selected,
      actions,
      entry,
      opens: row.sessionKey,
      age: clock.ageOf(summaryAgeAt(row.ask)),
      context: row.goal,
    })
  }
  const findingBlock = (row: ScopedFindingRow): Block => findingRowBlock(row, rows, scopedFindingId(row) === selected)
  const stops = drawStopGroups(page.stops, view.scope, rows, { resumeAll, apiErrorStops: page.apiErrorStops })
  const sources = view.degradedSources.filter(d => d.affectedSessionKeys.some(key => key !== rootKey))
  const runNodes = view.status.nodes.flatMap(n => n.children)
  const banners = [
    ...degradedBanners({ ...view, degradedSources: sources }),
    ...notTakingPressesBanners(runNodes, lookup).map(onlyOfItsKind),
  ]
  const top = withBlockedAgents(
    stops.blocks,
    page.blockedAgents.map(a => blockedAgentBlock(a, rootKey, null, rows)),
  )
  const groups: CoordinatorRows['groups'] = {
    ...(tab === 'needsYou' && {
      question: page.questions.map(askBlock),
      task: page.tasks.map(askBlock),
      pr: page.prAsks.map(askBlock),
    }),
    ...(tab === 'findings' && {
      issue: page.issues.map(findingBlock),
      opportunity: page.opportunities.map(findingBlock),
    }),
  }
  const asked = new Set(page.prAsks.flatMap(row => row.ask.pr?.refs ?? []))
  const prs = page.prs.flatMap(row => {
    const names = prSessionNames(row, rootKey)
    if (names.length === 0) return []
    const block = tab === 'prs' ? prRowBlock(row, rows, names) : null
    const needsYou = row.pr.needsYou === true && !asked.has(row.pr.ref)
    return [{ ref: row.pr.ref.toLowerCase(), names, needsYou, block }]
  })
  const blocks = [...top, ...Object.values(groups).flat(), ...prs.flatMap(pr => pr.block ?? [])]
  const under: CoordinatorRows = {
    selectedKey: selected,
    times: [
      ...(tab === 'needsYou'
        ? openRows([...page.stops, ...page.questions, ...page.tasks, ...page.prAsks]).map(r => summaryAgeAt(r.ask))
        : []),
      ...(tab === 'findings'
        ? openRows([...page.issues, ...page.opportunities]).map(r => summaryAgeAt(r.finding))
        : []),
    ],
    rowIdsByTab,
    ids: new Set(blocks.flatMap(idsIn)),
    notices: bannerBlocks(banners),
    top,
    groups,
    prs,
    page,
    isMissingSome: sources.length > 0,
    gaps: sessionGaps(view, rootKey),
    unsentLines: [],
    host: view.status.nodes[0]?.host ?? '',
    terminals: view.terminals,
  }

  return {
    banners,
    blocks,
    actions,
    replyTargets,
    selectedKey: selected,
    resumeAll: stops.resumeAll,
    under,
  }
}

/** What the sessions under the coordinator add to its Status, which lists the helpers in `children`. */
const teamUnder = (under: CoordinatorRows, children: readonly Child[]): StepsTeam =>
  teamOf(under.page, children, under.host, under.terminals, under.isMissingSome)

/** The step list of the coordinator's Status, with what the sessions it runs hold. `holds` is as `stepsPage` takes it. */
export function stepsUnder(
  { view, session, now, under, keepSteps }: StepsSource & { under: CoordinatorRows },
  holds: StepsHolds,
): StepsPage {
  const team = () => teamUnder(under, session.ledger.overview?.children ?? [])
  const build = (team: StepsTeam) => coordinatorSteps(view, session, now, team, holds)

  return keepSteps?.(under, team, build) ?? build(team())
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

/** The folds of a page that has none. */
const ALL_SHOWN = { isUnfolded: () => true, effectsOf: () => [] }

/**
 * The page of a session whose own inbox can't show, as while it is read or once its file is damaged: `message`, which
 * says why, then what the sessions it runs have on `tab`.
 */
export function messagePageBlocks(message: Message, under: CoordinatorRows | null, tab: ShownTab): Block[] {
  const said = [
    lineOf('message title', message.title, true),
    ...(message.hint === null ? [] : [lineOf('message hint', message.hint, false)]),
    ...(under?.notices ?? []),
  ]
  if (under === null) return said
  if (tab === 'overview') return [...said, ...partBlocks(teamParts(teamUnder(under, [])), ALL_SHOWN)]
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
    return rows.length === 0 ? [] : [groupHeading(g, openCount(rows)), ...rows]
  })

  return [...said, ...(tab === 'needsYou' ? under.top : []), ...groups]
}
