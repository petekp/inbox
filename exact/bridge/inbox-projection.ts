import { createHash } from 'node:crypto'
import { projectBanners } from './banner-view'
import { projectFolds } from './fold-view'
import { collapseProjection } from './collapse-view'
import type { ViewPreferences } from './collapse-view'
import { projectPrs } from './pr-view'
import { tabBadge } from '../../core/view/tabs'
import { remoteRowDigest, remoteRowDigests } from '../../core/remote/remote-commands'
import { emptyTab } from '../../core/view/empty-tab'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import { withDialogRow, type OpenDialog } from '../../core/view/dialog-row'
import { GOAL_RESULT_ID } from '../../core/domain/goal-result'
import type { OtherMachine } from '../../core/domain/other-machine'
import { sessionDisplayName } from '../../core/domain/session-tree'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { footerError } from '../../core/view/view'
import { projectRowGroups, reachesAgent } from './row-view'
import type { AllowedAction, NamedFrom, ViewIdentity } from './row-view'
import { isSentElsewhere } from '../../core/domain/named-asks'
import { sessionView, type SessionView } from '../../core/view/session-view'
import { isMaybeStale } from '../../core/view/band'
import { waitingCount, ROW_COPY } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { shownStopOf } from '../../core/view/banners'
import type { SignInHost } from '../../core/view/banners'
import type { Holds } from '../../core/view/timing'
import type { Session } from '../../types'
import { choiceKeys } from './choice-keys'
import { joinedPoints, NO_POINTS, pointsOf, projectPoints } from './points-view'
import { keyedPrLines } from './pr-line-keys'
import type { ProjectSource } from './project-list'
import { resumePress } from './resume-press'
import { projectResult } from './result-view'
import { projectStatus } from './status-view'
import { renderVersion, sessionRowsVersion } from './render-version'
import type { BannerView } from '../../core/view/banners'
import type { Result } from '../app.contract'

/** What a page reads of the person's other sessions, each only while it draws something from it. */
export type OtherSessions = ProjectSource & {
  /** For an open ask that reads as naming one. Null while the sessions are not read. */
  readNamed: () => Promise<NamedFrom | null>
}

type ProjectionSource = {
  sessionId: string
  agent: string
  /** The host the sign-in step names, as `readSession` reads it. */
  signInHost: SignInHost
  name: string
  connected: boolean
  waiting: boolean
  writtenAt: number
  fetching: boolean
  reliable: boolean
  canPublish: boolean
  durable: boolean
  actions: readonly string[]
  /** The banner of a host that stopped reading its press folder, with how to fix it. */
  notTakingPresses?: BannerView | null
  openDialog?: OpenDialog | null
  isReadFailed?: boolean
  turnReadFailedAt?: number | null
  isSendHeld?: boolean
  isTrimmed?: boolean
  hooksTrust?: HooksTrust | null
  otherMachine?: OtherMachine | null
  others?: OtherSessions
  /** The session as its host holds it, which a press's row versions are hashed from, as `asSaved` says. */
  published: Session
}

/** The session's view at a time of its own clock, with what a page holds in place. */
export type ViewAt = (now: number, holds: Holds) => SessionView

export async function projectInbox(
  binding: ViewIdentity,
  state: Session,
  source: ProjectionSource,
  now: number,
  holds: Holds,
  preferences: ViewPreferences,
) {
  const collapsedView = collapseProjection(state, preferences, now)
  const viewAt: ViewAt = (at, held) =>
    withDialogRow(
      sessionView(
        collapsedView.state,
        at,
        SETTLED_MS,
        held,
        {},
        false,
        {
          isReadFailed: source.isReadFailed === true,
          isFetchingPrs: source.fetching,
          turnReadFailedAt: source.turnReadFailedAt ?? null,
          openDialog: source.openDialog?.kind ?? null,
          isDemo: false,
        },
        source.otherMachine ?? null,
        source.published,
      ),
      source.openDialog ?? null,
      source.agent,
    )
  const view = viewAt(now, holds)
  const allowed = new Map<string, AllowedAction>()
  const { items, findings, closed, closedFindings } = state.ledger
  const rowIds = new Set<string>()
  for (const list of [items, findings, closed, closedFindings]) {
    for (const row of list) rowIds.add(row.id)
  }
  rowIds.add('goal')
  rowIds.add(GOAL_RESULT_ID)
  const decided = view.steps.decided?.choices ?? []
  for (const choice of decided) rowIds.add(choice.id)
  const versions = await remoteRowDigests(source.published, rowIds)
  const prVersion = await remoteRowDigest(source.published, 'pr:remote')
  const remoteActions = source.actions
  const foldPlans = projectFolds(view, collapsedView.offer)
  const foldVersion = createHash('sha256')
    .update(
      JSON.stringify([
        state.ledger,
        state.prViews,
        state.lastActions,
        foldPlans.map(({ records: _records, ...targets }) => targets),
      ]),
    )
    .digest('hex')
  const namesAnother = state.ledger.items.some(isSentElsewhere)
  const groups = projectRowGroups(
    binding,
    view,
    versions,
    allowed,
    remoteActions,
    now,
    collapsedView.offer,
    source.agent,
    source.isSendHeld === true,
    namesAnother ? ((await source.others?.readNamed()) ?? null) : null,
  )
  const { points, pointFiles } = projectPoints({
    state,
    view,
    binding,
    actions: remoteActions,
    versions,
    allowed,
    otherMachine: source.otherMachine ?? null,
    drafted: holds.drafted ?? [],
  })
  const { overview } = state.ledger
  const statusEmpty = emptyTab(view, { tab: 'overview', isGoalFieldOpen: false })
  const hasEmptyTab =
    statusEmpty !== null ||
    view.prs.drawn.length === 0 ||
    [groups.asks, groups.findings].some(rows => rows.length === 0)
  const others = hasEmptyTab || source.others?.hasOpenRow ? source.others?.list() : null
  const listedProjects = source.others?.isOfSession ? (others?.projects.length ?? 0) : undefined
  const isCutOff = shownStopOf(state)?.kind === 'cut-off'
  const emptyFor = (tab: 'needsYou' | 'findings', listed: typeof groups.askGroups) =>
    emptyTab(view, {
      tab,
      agent: source.agent,
      drawn: listed.reduce((n, group) => n + group.rows.length, 0),
      hasBlocker: tab === 'needsYou' && (source.waiting || isCutOff),
      listedProjects,
    })
  const asksEmpty = emptyFor('needsYou', groups.askGroups)
  const findsEmpty = emptyFor('findings', groups.findingGroups)
  const sessionActions = source.durable ? remoteActions : []
  const resume = await resumePress(
    { state, published: source.published, binding, actions: sessionActions, versions, allowed },
    view.steps.stop?.isContinueSent === true,
  )
  const prLines = keyedPrLines(view.steps, {
    binding,
    actions: sessionActions,
    drawn: view.prs.drawn,
    prVersion,
    versions,
    allowed,
  })
  return {
    view,
    viewAt,
    versions,
    allowed,
    pointFiles,
    snapshot: {
      banners: await projectBanners(
        state,
        source.published,
        source.signInHost,
        view.status.error,
        binding,
        sessionActions,
        versions,
        allowed,
        source.notTakingPresses,
        source.hooksTrust ?? null,
        source.isTrimmed === true,
      ),
      foldPlans,
      foldVersion,
      sendLabel: ROW_COPY.send,
      discardLabel: ROW_COPY.discard,
      collapseInput: collapsedView.collapseInput,
      collapsed: collapsedView.collapsed,
      collapses: collapsedView.collapses,
      session: source.sessionId,
      name: sessionDisplayName(source.name, UNNAMED_SESSION),
      connected: source.connected,
      updatedAt: source.writtenAt,
      serverNow: now,
      running: state.presence.isTurnRunning,
      failure: [
        !source.reliable
          ? 'Replies are paused because this host’s clock could not be read.'
          : !source.canPublish
            ? 'This host cannot publish private replies.'
            : null,
      ]
        .filter(Boolean)
        .join(' '),
      fresh: source.reliable && !isMaybeStale(view.sync.ledger),
      statusError: footerError('overview', view.status, view.statusPage) ?? '',
      ...groups,
      ...projectPrs(
        view,
        { ...state.prViews, isFetching: source.fetching },
        source.agent,
        now,
        collapsedView.offer,
        {
          binding,
          version: prVersion,
          versions,
          allowed,
          actions: sessionActions,
        },
        source.isSendHeld === true,
        listedProjects,
      ),
      projects: others?.projects ?? [],
      points: joinedPoints(others?.points ?? NO_POINTS, points),
      asksBadge:
        tabBadge('needsYou', { needsYou: view.needsYou.count, findings: view.findings.count, prs: view.prs.count }) ??
        '',
      findsBadge:
        tabBadge('findings', { needsYou: view.needsYou.count, findings: view.findings.count, prs: view.prs.count }) ??
        '',
      prsBadge:
        tabBadge('prs', { needsYou: view.needsYou.count, findings: view.findings.count, prs: view.prs.count }) ?? '',

      asksEmptyTitle: asksEmpty?.title ?? '',
      asksEmptyTitleEnd: asksEmpty?.titleEnd ?? '',
      asksEmptyHint: asksEmpty?.hint ?? '',
      findsEmptyTitle: findsEmpty?.title ?? '',
      findsEmptyHint: findsEmpty?.hint ?? '',
      ...projectStatus(
        { statusPage: view.statusPage, steps: prLines.page },
        {
          folds: preferences.folds,
          command: {
            binding,
            version: versions.get('goal') ?? '',
            goalSetAt: [overview?.goal?.setAt ?? null, overview?.undoneGoals?.at(-1)?.setAt ?? null],
            goalPressedAt: [state.lastActions.goal?.at ?? null, overview?.goalRemoved?.removedAt ?? null],
            allowed,
            actions: remoteActions,
          },
          resume,
          choices: choiceKeys(decided, { binding, actions: sessionActions, versions, allowed }),
          prKeys: prLines.keys,
          empty: statusEmpty,
          result: projectResult({
            state,
            result: view.statusPage.goal?.result ?? null,
            binding,
            actions: sessionActions,
            versions,
            allowed,
            otherMachine: source.otherMachine ?? null,
            files: pointFiles,
          }),
        },
      ),
      questionCount: waitingCount(view.needsYou.questions),
      taskCount: waitingCount([...view.needsYou.tasks, ...view.needsYou.prs]),
    },
  }
}

type ProjectedSnapshot = Omit<Result<'loadInbox'>, 'key' | 'readOnly' | 'connectionState' | 'rowVersion' | 'prVersion'>

function readOnlySnapshot(snapshot: ProjectedSnapshot): ProjectedSnapshot {
  const gate = (action: ProjectedSnapshot['asks'][number]['actions'][number]) => ({
    ...action,
    disabled: action.disabled || reachesAgent(action),
  })
  const buttons = (values: ProjectedSnapshot['asks'][number]['actions']) => values.map(gate)
  const rows = (values: ProjectedSnapshot['asks']) =>
    values.map(row => ({
      ...row,
      actions: buttons(row.actions),
      shownActions: buttons(row.shownActions),
      allActions: buttons(row.allActions),
      options: row.options.map(option => ({ ...option, button: gate(option.button) })),
      allOptions: row.allOptions.map(option => ({ ...option, button: gate(option.button) })),
    }))
  const groups = (values: ProjectedSnapshot['askGroups']) =>
    values.map(group => ({
      ...group,
      rows: rows(group.rows),
      actions: buttons(group.actions),
    }))
  const askGroups = groups(snapshot.askGroups)
  const findingGroups = groups(snapshot.findingGroups)
  return {
    ...snapshot,
    banners: snapshot.banners.map(banner => ({ ...banner, disabled: true })),
    prLines: snapshot.prLines.map(line => ({
      ...line,
      controls: line.controls.map(control => ({
        ...control,
        disabled: control.disabled || control.href === '',
      })),
    })),
    statusGoalKey: '',
    statusStop: { ...snapshot.statusStop, disabled: true },
    statusResult: snapshot.statusResult.map(result => ({ ...result, hostKey: '' })).filter(result => result.key !== ''),
    statusDecided: {
      ...snapshot.statusDecided,
      choices: snapshot.statusDecided.choices.map(choice => ({
        ...choice,
        key: '',
        takeBackKey: '',
        label: '',
        command: '',
        disabled: true,
      })),
    },
    statusActions: snapshot.statusActions.map(a => ({ ...a, disabled: true })),
    asks: askGroups.flatMap(group => group.rows),
    findings: findingGroups.flatMap(group => group.rows),
    askGroups,
    findingGroups,
  }
}

/** Applies read-only button gating and computes `rowVersion` for a single session snapshot. */
export function finalizeSessionSnapshot(
  snapshot: ProjectedSnapshot,
  key: string,
  connectionState: string,
  readOnly: boolean,
): Result<'loadInbox'> {
  const projection = readOnly ? readOnlySnapshot(snapshot) : snapshot
  return {
    ...projection,
    points: pointsOf(projection.points, key, readOnly),
    key,
    connectionState,
    readOnly,
    rowVersion: sessionRowsVersion(projection, readOnly),
    prVersion: renderVersion(projection.prLines),
  }
}
