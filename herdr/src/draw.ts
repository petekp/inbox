import { stoppingFirst } from '../../core/domain/ask-order'
import type { RowView } from '../../core/view/rows'
import { ROW_COPY, fieldExit, rowMark, rowTitle, shortAgo, waitingCount } from '../../core/view/rows'
import { bannerOf, tabBarBanners } from '../../core/view/banners'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { stopBlocks } from './draw-stop'
import { pressReadingBlocks } from './draw-press-reading'
import type { PressReadingScreen } from './draw-press-reading'
import type { StopScreen } from './draw-stop'
import type { BannerView } from '../../core/view/banners'
import { unsentText } from '../../core/view/band'
import { emptyTab, readingSessionsText } from '../../core/view/empty-tab'
import { rowAgeAt, rowFeedbackText } from '../../core/view/feedback'
import { takesPrPress } from '../../core/remote/remote-actions'
import { withPrButtons, withPrLines, withStatesOnce } from '../../core/view/steps-rows'
import type { SessionView } from '../../core/view/session-view'
import type { StepsHolds } from '../../core/view/steps-left'
import { shownGroups } from '../../core/view/shown-groups'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { footerError } from '../../core/view/view'
import type { UiState } from '../../core/view/ui-controller-types'
import type { NamedSession } from '../../core/domain/named-session'
import type { Item, Session } from '../../types'
import { button, commandLine, emptyBlock } from './blocks'
import type { Block, BodyLine, Field, RowBlock } from './blocks'
import { commentBlocks, prTabBlocks } from './draw-prs'
import { groupsOf, type Group } from './tab-rows'
import { runPrs, stepsUnder, type CoordinatorRows } from './draw-coordinator'
import { listedCount, withProjects, type ProjectRows } from './draw-project-list'
import { groupHeading, openCount } from './row-groups'
import { markOf, settledRowBlock } from './draw-settled'
import { rowStatus } from './row-status'
import { openRowButtons, settledRowButtons } from './row-buttons'
import { prEffectsOf } from './draw-status-pr'
import { prLineOut } from './pr-line-out'
import type { PrPresses } from './pr-line-out'
import { stepsBlocks } from './draw-steps'
import type { KeepSteps } from './kept-steps'
import { isChoiceId } from '../../core/domain/choices'
import { GOAL_KEYS_ID, goalSubmitLabel } from '../../core/view/status-keys'
import { openGoalDraft } from '../../core/view/suggested-goals'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { spansOf } from './styled-words'

/** The look's name for its texts, which follow the desktop look's words, not the terminal's. */
const LOOK = 'herdr'

/**
 * What the drawing reads of the look's state: the tab, the row its cursor is on, what the person unfolded, and the row
 * whose field is open, or `GOAL_KEYS_ID` for the goal's. `holds` is as `stepsPage` takes it. A
 * question's draft holds the answers to its points not sent.
 */
export type LookUi = {
  tab: ShownTab
  selected: string | null
  optionsShown: string[]
  statusUnfolded: string[]
  typing: string | null
  holds: StepsHolds
  drafts: UiState['drafts']
}

/** The session another one's item sends the person to, or null. */
export type NamedElsewhere = (item: Item) => NamedSession | null

/** What one draw of a session shows, from its published file. */
export type LookScreen = {
  view: SessionView
  agent: string
  now: number
  shownSince: number
  /** Whether the host could not find gh, which the session's PR state records and the shared view leaves out. */
  isGhMissing: boolean
  /** Whether the host has a PR fetch running, from the published file. */
  isFetchingPrs: boolean
  /** Whether Claude Code holds the inbox's messages after the person stopped the session, from the published file. */
  isSendHeld: boolean
  /** The turn's stop, which the Asks tab draws at its top, or null while the session runs or has not stopped. */
  stop: StopScreen | null
  /** Whether the session stopped where Resume can continue, on a host that takes that press from the look. */
  canContinue: boolean
  /** Whether the session's host takes a reply to a choice the agent made alone. */
  canChangeChoices: boolean
  /** The presses the session's host takes from the look, from the published file. */
  remoteActions: readonly string[]
  /** The look's presses on the session, which the PR lines of Status read. */
  prPresses: PrPresses
  /** The banner under the tabs while the session is not signed in, or null. */
  signIn: BannerView | null
  /** Why Codex does not run the inbox's hooks, from the published file, or null when it runs them or did not say. */
  hooksTrust: HooksTrust | null
  /** The result of a press whose row the tab no longer shows, while it shows. */
  pressNote: { text: string; isError: boolean } | null
  /** The session's host stopped reading its presses, which every tab says at its top, or null. */
  pressReading: PressReadingScreen | null
  /** The session with the presses the look draws applied, which a coordinator's Status is built from again. */
  session: Session
  /** What the sessions it runs add to each tab, or null for a session that runs none. */
  under: CoordinatorRows | null
  /** The list of the person's projects, or null on a tab that draws none. */
  projects?: ProjectRows | null
  /** Finds the session a row's item sends the person to. */
  named?: NamedElsewhere
  /** Keeps the step list of a coordinator between pages, or null when each page builds its own. */
  keepSteps?: KeepSteps | null
}

/** An open field's buttons: Discard for a held reply or Cancel, then Send or the goal's Save. */
function fieldOf(rowId: string, isDiscard: boolean, send: string = ROW_COPY.send): Field {
  const leave = isDiscard ? ROW_COPY.discard : ROW_COPY.cancel

  return {
    rowId,
    buttons: inFieldOrder({
      submit: button(`${rowId} send`, send, FIELD_EMPHASIS.submit, { is: 'send', rowId }),
      leave: button(`${rowId} leave`, leave, FIELD_EMPHASIS.leave, { is: 'leave', rowId, isDiscard }),
    }),
  }
}

function rowBody(row: RowView): BodyLine[] {
  const detail = row.detail ?? (row.type === 'pr' ? row.pointLines : null) ?? ''
  const lines: BodyLine[] = [
    ...(row.commandLine ? [commandLine(row.commandLine)] : []),
    { part: 'holdsUp', text: (row.type === 'pr' ? null : row.noteLine) ?? '', tone: 'muted' },
    { part: 'context', text: row.contextLine ?? '', tone: 'muted' },
    { part: 'detail', text: detail, ...spansOf(detail), tone: null },
    { part: 'file', text: row.fileName ? `${ROW_COPY.relevantFile}${row.fileName}` : '', tone: 'muted' },
  ]

  return lines.filter(l => l.text || l.lead)
}

/** How long ago the row's press was made, once it has an age, else how long ago the row arrived. */
function rowAge(row: RowView, now: number): string | null {
  const at = rowAgeAt(row.feedback, row.at)

  return at === null ? null : shortAgo(now - at)
}

function rowBlock(row: RowView, ui: LookUi, selected: string | null, screen: LookScreen): RowBlock {
  const { state, feedback: f } = row
  const isCollapsed = screen.view.collapsed.includes(row.id)
  if (state.is === 'settled') {
    const age = row.openAgeAt === null ? null : shortAgo(screen.now - row.openAgeAt)
    const settled = settledRowBlock(row, state, { id: row.id, undoId: `${row.id} undo`, age })
    const buttons = [...settledRowButtons(row, screen), ...settled.buttons]
    return { ...settled, ...(isCollapsed && { isCollapsed }), buttons }
  }
  const text = rowFeedbackText(row, LOOK)
  const isSelected = row.id === selected
  const isOpen = isSelected && !isCollapsed
  const isTyping = ui.typing === row.id
  const open = isOpen ? openRowButtons(row, ui, screen, text) : null

  return {
    kind: 'row',
    id: row.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, LOOK),
    ...(row.type === 'pr' && row.noteLine ? { source: row.noteLine, isPlainSource: true as const } : {}),
    age: rowAge(row, screen.now),
    feedback: f && rowStatus(f, part => rowFeedbackText(row, LOOK, part)),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed && { isCollapsed }),
    body: open ? [...rowBody(row), ...open.body] : [],
    buttons: open?.buttons ?? [],
    field: isOpen && isTyping ? fieldOf(row.id, fieldExit(row) === 'discard') : null,
    ...(open?.warning && { warning: open.warning }),
  }
}

/** A PR's row with the comments open under it, or the row alone. */
const withComments = (row: RowBlock, comments: RowBlock[]): RowBlock[] =>
  comments.length === 0 ? [row] : [{ ...row, tree: [{ depth: 0, is: 'down' }] }, ...comments]

/** A group: its heading with the count that waits, its rows, then those of the sessions it runs, as `stoppingFirst` puts them. */
function groupBlocks(g: Group, ui: LookUi, selected: string | null, screen: LookScreen): Block[] {
  const runRows = screen.under?.groups[g.kind] ?? []

  return [
    groupHeading(g, waitingCount(g.rows) + openCount(runRows)),
    ...stoppingFirst(
      [
        ...g.rows.map(r => ({
          holds: r.type === 'dialog',
          stops: r.item !== null && screen.under?.page.ownLeads.has(r.item.id) === true,
          rows: withComments(rowBlock(r, ui, selected, screen), commentBlocks(screen, r, ui)),
        })),
        ...runRows.map(b => ({ holds: false, stops: screen.under?.page.leads.has(b.id) === true, rows: [b] })),
      ],
      screen.under?.page.hasStopping,
    ),
  ]
}

/** Says that a group the tab leaves out may still get rows, from the sessions it runs whose files are not read yet. */
const readingNote = (unread: number): Block => ({
  kind: 'note',
  id: 'reading sessions',
  text: readingSessionsText(unread),
  tone: 'muted',
  isHead: false,
  isAtEdge: false,
  isStrong: false,
  depth: 0,
})

function rowTabBlocks(screen: LookScreen, ui: LookUi, tab: 'needsYou' | 'findings'): Block[] {
  const groups = groupsOf(screen.view, tab, screen.shownSince)
  const { under, projects } = screen
  const top = tab === 'needsYou' ? [...stopBlocks(screen.stop, screen.now), ...(under?.top ?? [])] : []
  const shown = shownGroups(groups, g => g.rows.length + (under?.groups[g.kind] ?? []).length)
  const unreadSessions = under?.page.unreadSessions ?? 0
  const unsent = unsentText(screen.view.lastActions) ?? under?.gaps.unsent ?? null
  const namesUnsent = tab === 'needsYou' && unsent !== null
  const empty = emptyTab(screen.view, {
    tab,
    agent: screen.agent,
    drawn: shown.length,
    hasBlocker: top.length > 0 || (under?.isMissingSome === true && !namesUnsent),
    unreadSessions,
    gaps: under?.gaps,
    listedProjects: listedCount(projects),
  })
  const unsentLines = under?.unsentLines ?? []
  if (empty && unsentLines.length > 0) return [...unsentLines, { kind: 'gap', id: 'gap unsent' }]
  if (empty) return [emptyBlock(tab, empty, null, projects?.isWhole)]
  const mayGetGroup = unreadSessions > 0 && shown.length < groups.length

  return [
    ...top,
    ...shown.flatMap((g, n): Block[] => [
      ...(n > 0 ? [{ kind: 'rule', id: `rule ${g.kind}`, text: null } as const] : []),
      ...groupBlocks(g, ui, ui.selected, screen),
    ]),
    ...(mayGetGroup ? [readingNote(unreadSessions)] : []),
  ]
}

export type TabCell = { id: ShownTab; label: string; symbol: string; badge: string | null; isSelected: boolean }

/** A session's tabs with their counts, which take in the sessions it runs. Its own are blank until its file is read. */
export function tabCells(view: SessionView | null, under: CoordinatorRows | null, tab: ShownTab): TabCell[] {
  const ownRefs = view?.prs.drawn.map(d => d.pr.ref) ?? []
  const counts = {
    needsYou: (view?.needsYou.count ?? 0) + (under?.page.counts.needsYou ?? 0),
    findings: (view?.findings.count ?? 0) + (under?.page.counts.findings ?? 0),
    prs: (view?.prs.count ?? 0) + runPrs(under, ownRefs).filter(pr => pr.needsYou).length,
  }

  return shownTabs().map(t => ({
    id: t.id,
    label: t.label,
    symbol: t.symbol,
    badge: tabBadge(t.id, counts),
    isSelected: t.id === tab,
  }))
}

/** The banners under the tabs, as every look draws them. */
export function chrome(screen: LookScreen, tab: ShownTab): { banners: BannerView[] } {
  const error = footerError(tab, screen.view.status, screen.view.statusPage)

  const host = screen.hooksTrust ? [bannerOf('hooks-trust', HOOKS_TRUST_TEXT[screen.hooksTrust])] : []

  return { banners: tabBarBanners(screen.signIn, host, error, screen.pressNote) }
}

export function tabBlocks(screen: LookScreen, ui: LookUi): Block[] {
  const blocks = withProjects(tabListBlocks(screen, ui), screen.projects ?? null)

  return [...pressReadingBlocks(screen.pressReading), ...(screen.under?.notices ?? []), ...blocks]
}

/** The session's view, whose steps on a coordinator's page take in what the sessions it runs hold. */
function withTeamSteps({ under, ...screen }: LookScreen, holds: StepsHolds): SessionView {
  return under === null ? screen.view : { ...screen.view, steps: stepsUnder({ ...screen, under }, holds) }
}

/** The view the Status tab draws, with only the presses its host takes on a PR line, and the look's own presses on it. */
function statusViewOf(screen: LookScreen, holds: StepsHolds): SessionView {
  const view = withTeamSteps(screen, holds)

  const taken = withPrButtons(view.steps, action => takesPrPress(screen.remoteActions, action))
  const pressed = withPrLines(taken, pr => prLineOut(pr, screen.prPresses))

  return { ...view, steps: withStatesOnce(pressed) }
}

function tabListBlocks(screen: LookScreen, ui: LookUi): Block[] {
  if (ui.tab === 'overview') {
    const shown = statusViewOf(screen, ui.holds)
    const goalField =
      ui.typing === GOAL_KEYS_ID ? fieldOf(GOAL_KEYS_ID, false, goalSubmitLabel(screen.view.statusPage)) : null
    const choiceField = ui.typing !== null && isChoiceId(ui.typing) ? fieldOf(ui.typing, false) : null
    const unread = screen.under?.page.unreadSessions ?? 0
    const page = stepsBlocks(shown, {
      isUnfolded: (id: string) => ui.statusUnfolded.includes(id),
      effectsOf: prEffectsOf(screen.view.prs.drawn),
      goalField,
      goalDraft: openGoalDraft(ui),
      choiceField,
      canContinue: screen.canContinue,
      canChangeChoices: screen.canChangeChoices,
      isOverList: screen.projects?.isWhole === true,
    })

    return unread > 0 ? [...page, readingNote(unread)] : page
  }
  if (ui.tab === 'prs') return prTabBlocks(screen, ui)

  return rowTabBlocks(screen, ui, ui.tab)
}
