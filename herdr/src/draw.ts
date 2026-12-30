import { stoppingFirst } from '../../core/domain/ask-order'
import type { RowPress } from '../../core/domain/presses'
import type { RowView } from '../../core/view/rows'
import {
  ROW_COPY,
  actionLabel,
  fieldExit,
  replyHint,
  isWaitingRow,
  rowMark,
  rowTitle,
  shortAgo,
  waitingCount,
} from '../../core/view/rows'
import { rowKeyPlan, rowPlanWarning } from '../../core/view/action-plan'
import type { PlannedKey, RowKeyPlan } from '../../core/view/action-plan'
import type { RowWait } from '../../core/view/open-row'
import { withGoThere } from '../../core/view/go-there'
import { localEffects } from '../../core/domain/help-steps'
import { bannerOf, tabBarBanners } from '../../core/view/banners'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { stopBlocks } from './draw-stop'
import { pressReadingBlocks } from './draw-press-reading'
import type { PressReadingScreen } from './draw-press-reading'
import type { StopScreen } from './draw-stop'
import type { BannerView } from '../../core/view/banners'
import { emptyTab, readingSessionsText } from '../../core/view/empty-tab'
import { rowAgeAt, rowFeedbackText } from '../../core/view/feedback'
import { coordinatorSteps } from '../../core/view/session-view'
import { takesPrPress } from '../../core/remote/remote-actions'
import { withPrButtons, withPrLines, withStatesOnce } from '../../core/view/steps-rows'
import type { SessionView } from '../../core/view/session-view'
import type { StepsHolds } from '../../core/view/steps-left'
import { shownGroups } from '../../core/view/shown-groups'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { isDrawnInPlace } from '../../core/view/timing'
import { footerError } from '../../core/view/view'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import type { UiState } from '../../core/view/ui-controller-types'
import type { NamedSession } from '../../core/domain/named-session'
import type { Item, PressKind, Session } from '../../types'
import { answerLines, resultsLine, sideBySideOf } from './answer-lines'
import { button, commandLine, emptyBlock, sessionButtons } from './blocks'
import type { Block, BodyLine, Button, Does, Field, RowBlock } from './blocks'
import { outsideOf, prTabBlocks } from './draw-prs'
import { runPrs, teamUnder, type CoordinatorRows } from './draw-coordinator'
import { withProjects, type ProjectRows } from './draw-project-list'
import { ASK_GROUPS, FIND_GROUPS, groupHeading, openCount } from './row-groups'
import type { GroupKind } from './row-groups'
import { prRowWaits } from '../../core/view/pr-rows'
import { openPrViews } from '../../core/view/pr-views'
import { markOf, settledRowBlock } from './draw-settled'
import { rowStatus } from './row-status'
import { prEffectsOf } from './draw-status-pr'
import { prLineOut } from './pr-line-out'
import type { PrPresses } from './pr-line-out'
import { stepsBlocks } from './draw-steps'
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
}

/** What a row's press does. A Local step lists its opens and copies, which the look runs itself. */
function rowDoes(row: RowView, press: RowPress, kind: PressKind, agent: string): Does {
  if (press.action === 'type') return { is: 'type', rowId: row.id, text: '', hint: replyHint(row, agent) }
  if (press.action === 'discard') return { is: 'leave', rowId: row.id, isDiscard: true }
  const effects = kind === 'local' ? localEffects(row, press) : []

  return { is: 'press', press, effects, kind }
}

/**
 * The row's buttons in the plan's order: its options or its results, which the connector leads to, then its keys, then
 * its follow-ups.
 */
function rowButtons(row: RowView, plan: RowKeyPlan, agent: string, points: Button | null = null): Button[] {
  const { options, results, keys, more, sessionKey } = plan
  const answers = options.map((o, n): Button => ({
    ...button(
      `${row.id} ${n}`,
      actionLabel(o.action),
      o.action.emphasis,
      rowDoes(row, o.action.press, o.action.kind, agent),
      o.hotkey ?? null,
    ),
    isOut: o.action.isOut,
    isOption: true,
    ...(o.action.isPrimary ? { unmarkedLabel: o.action.label } : {}),
  }))

  const keyButton = (k: PlannedKey, n: number): Button => {
    const id = `${row.id} ${options.length + n}`
    if (k.slot === 'allOptions') return button(id, k.label, k.emphasis, { is: 'view', change: { showOptions: row.id } })
    if (k.slot === 'retry') return button(id, k.label, k.emphasis, rowDoes(row, k.press, k.kind, agent))
    const { action } = k
    const does = rowDoes(row, action.press, action.kind, agent)

    return {
      ...button(id, actionLabel(action), action.emphasis, does, k.hotkey ?? null),
      isOut: action.isOut,
      ...(action.isFollowUp ? { isFollowUp: true as const } : {}),
      ...(action.icon === 'open' ? { isOpening: true as const } : {}),
    }
  }

  const isReply = (k: PlannedKey) => 'action' in k && k.action.press.action === 'type'
  const isPreviews = (k: PlannedKey) => 'action' in k && k.action.press.action === 'previews'
  const lineOf = (k: PlannedKey, n: number) => {
    if (points && isPreviews(k)) return []
    const drawn = keyButton(k, results.length + n)
    return points && isReply(k) ? [points, drawn] : [drawn]
  }

  return [
    ...answers,
    ...results.map((k, n): Button => ({ ...keyButton(k, n), isOption: true })),
    ...sessionButtons(row.id, sessionKey),
    ...[...keys, ...more].flatMap(lineOf),
  ]
}

/** The way to the page of the row's points, with how many are answered, or null on a row that has none. */
function pointsButtonOf(row: RowView, ui: LookUi, view: SessionView): Button | null {
  const points = pointsButton(ui, view, row)
  if (!points) return null
  const { hotkey, event } = points
  const emphasis = row.item?.options.length ? 'normal' : 'primary'

  return button(`${row.id} points`, pointsLabel(points), emphasis, { is: 'points', event }, hotkey)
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

function rowBody(row: RowView, answers: BodyLine[]): BodyLine[] {
  const lines: BodyLine[] = [
    ...(row.commandLine ? [commandLine(row.commandLine)] : []),
    { part: 'holdsUp', text: row.holdsUpLine ?? '', tone: 'muted' },
    { part: 'context', text: row.contextLine ?? '', tone: 'muted' },
    { part: 'detail', text: row.detail ?? '', ...spansOf(row.detail ?? ''), tone: null },
    { part: 'file', text: row.fileName ? `${ROW_COPY.relevantFile}${row.fileName}` : '', tone: 'muted' },
    ...answers,
  ]

  return lines.filter(l => l.text || l.lead || l.optionIds)
}

/** How long ago the row's press was made, once it has an age, else how long ago the row arrived. */
function rowAge(row: RowView, now: number): string | null {
  const at = rowAgeAt(row.feedback, row.at)

  return at === null ? null : shortAgo(now - at)
}

function rowBlock(row: RowView, ui: LookUi, selected: string | null, screen: LookScreen): RowBlock {
  const { state, feedback: f } = row
  const isAllShown = ui.optionsShown.includes(row.id)
  const isCollapsed = screen.view.collapsed.includes(row.id)
  if (state.is === 'settled') {
    const age = row.openAgeAt === null ? null : shortAgo(screen.now - row.openAgeAt)
    const settled = settledRowBlock(row, state, { id: row.id, undoId: `${row.id} undo`, age })
    const plan = rowKeyPlan(row, isAllShown, outsideOf(screen))
    const buttons = [...rowButtons(row, plan, screen.agent), ...settled.buttons]
    return { ...settled, ...(isCollapsed && { isCollapsed }), buttons }
  }
  const text = rowFeedbackText(row, LOOK)
  const isSelected = row.id === selected
  const isOpen = isSelected && !isCollapsed
  const isTyping = ui.typing === row.id
  const named = isOpen && row.item ? (screen.named?.(row.item) ?? null) : null
  const plan = isOpen ? withGoThere(rowKeyPlan(row, isAllShown, outsideOf(screen)), named) : null
  const buttons = plan ? rowButtons(row, plan, screen.agent, pointsButtonOf(row, ui, screen.view)) : []
  const answers = plan?.options.map((o, n) => ({ buttonId: `${row.id} ${n}`, note: o.note })) ?? []
  const warning = plan ? rowPlanWarning(plan, screen.isSendHeld, text) : null

  return {
    kind: 'row',
    id: row.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, LOOK),
    age: rowAge(row, screen.now),
    feedback: f && rowStatus(f, part => rowFeedbackText(row, LOOK, part)),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed && { isCollapsed }),
    body: plan ? rowBody(row, plan.results.length > 0 ? [resultsLine(buttons)] : answerLines(answers)) : [],
    ...(plan?.connector ? { connector: plan.connector } : {}),
    ...(plan ? sideBySideOf(answers, plan.answerRow) : {}),
    buttons: isTyping ? buttons.filter(b => b.isOption) : buttons,
    field: isOpen && isTyping ? fieldOf(row.id, fieldExit(row) === 'discard') : null,
    ...(warning && { warning }),
  }
}

type Group = { kind: GroupKind; title: string; rows: RowView[] }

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
          rows: [rowBlock(r, ui, selected, screen)],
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

function groupsOf(view: SessionView, tab: 'needsYou' | 'findings', shownSince: number): Group[] {
  if (tab === 'needsYou')
    return ASK_GROUPS.map(g => ({ ...g, rows: view.needsYou[g.list].filter(r => isDrawnInPlace(r, shownSince)) }))

  return FIND_GROUPS.map(g => ({
    ...g,
    rows: view.findings.rows.filter(r => r.finding?.kind === g.kind && isDrawnInPlace(r, shownSince)),
  }))
}

/** Whether `tab` has nothing of the page's own session, so the list of projects can fill it. */
export const isOwnTabEmpty = (
  view: SessionView,
  tab: 'needsYou' | 'findings',
  shownSince: number,
  stop: StopScreen | null,
): boolean => !(tab === 'needsYou' && stop !== null) && groupsOf(view, tab, shownSince).every(g => g.rows.length === 0)

const waitsOf = (groups: Group[], collapsed: string[]): RowWait[] =>
  groups
    .flatMap(g => g.rows)
    .map(r => ({
      id: r.id,
      isWaiting: isWaitingRow(r),
      isCollapsed: collapsed.includes(r.id),
      hasResponse: r.hasResponse,
    }))

/** The rows a tab lists, in order, whether each waits on the person, and whether the person collapsed it. */
export function rowWaits(screen: LookScreen, tab: ShownTab): RowWait[] {
  const { view, shownSince } = screen
  if (tab === 'prs') return prRowWaits(openPrViews(view.prs.drawn), view.lastActions, view.collapsed)

  return tab === 'overview' ? [] : waitsOf(groupsOf(view, tab, shownSince), view.collapsed)
}

function rowTabBlocks(screen: LookScreen, ui: LookUi, tab: 'needsYou' | 'findings'): Block[] {
  const groups = groupsOf(screen.view, tab, screen.shownSince)
  const { under, projects } = screen
  const isOverList = projects?.isWhole === true
  const top = tab === 'needsYou' ? [...stopBlocks(screen.stop, screen.now), ...(under?.top ?? [])] : []
  const shown = shownGroups(groups, g => g.rows.length + (under?.groups[g.kind] ?? []).length)
  const unreadSessions = under?.page.unreadSessions ?? 0
  const empty = emptyTab(screen.view, {
    tab,
    agent: screen.agent,
    drawn: shown.length,
    hasBlocker: top.length > 0 || under?.isMissingSome === true,
    unreadSessions,
    isOverList,
  })
  if (empty) return [emptyBlock(tab, empty, null, isOverList ? 'over list' : 'top')]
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
function withTeamSteps({ view, session, now, under }: LookScreen, holds: StepsHolds): SessionView {
  if (under === null) return view
  const team = teamUnder(under, session.ledger.overview?.children ?? [])

  return { ...view, steps: coordinatorSteps(view, session, now, team, holds) }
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
