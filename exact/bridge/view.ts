import { desktopView } from './desktop'
import { projectInbox, type OtherSessions, type ViewAt } from './inbox-projection'
import { NO_VIEW_PREFERENCES } from './collapse-view'
import type { ViewPreferences } from './collapse-view'
import { agentClock } from './remote-clock'
import { fileChangedAt, noteLastRead } from './last-read'
import { summaryAskCount } from '../../core/remote/summary'
import { LEGACY_REMOTE_ACTIONS, REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import type { ReadEnvelope } from '../../core/remote/herdr-read'
import type { OpenDialog } from '../../core/view/dialog-row'
import type { SessionView } from '../../core/view/session-view'
import type { Session } from '../../types'
import { ROW_COPY } from '../../core/view/rows'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import type { AllowedAction } from './row-view'
import { NO_STEPS } from './steps-view'
import { keepPointFiles } from './point-pictures'
import { NO_POINTS } from './points-view'
import { NO_SUGGESTED } from './suggested-view'
import { NO_HOLDS } from '../../core/view/timing'
import { publishedTerminal } from './remote'
import { readInbox, UnreadableInbox } from './read-inbox'
import { activeBinding, boundTerminal } from './binding'
import type { HostBinding } from './binding'
import type { Result } from '../app.contract'
import { notTakingPressesBanner } from '../../core/view/press-reading'
import { isHooksTrust } from '../../core/view/hooks-trust'
import { listTerminals } from './core'
import { terminalNamer } from './terminal-name'

/** Whether the session's host could not read its saved inbox, so the view lists no rows. */
export const isReadFailed = ({ sync: { ledger } }: SessionView): boolean =>
  ledger.is === 'unavailable' && ledger.why === 'read-failed'

type Snapshot = Omit<Result<'loadInbox'>, 'key' | 'readOnly' | 'connectionState' | 'rowVersion' | 'prVersion'>
type AllowedPress = AllowedAction
export type CurrentView = {
  binding: HostBinding
  projectFolder: string | null
  canPublish: boolean
  /** Whether the clock of the session's computer could be read. Without it, `serverNow` is the session's last write. */
  isClockKnown: boolean
  snapshot: Snapshot
  session: Session
  openDialog?: OpenDialog | null
  view: SessionView
  viewAt: ViewAt
  envelope: Omit<ReadEnvelope, 'terminal' | 'format' | 'session'> & { terminal?: string }
  versions: Map<string, string>
  allowed: Map<string, AllowedPress>
  /** The paths of the files its points show and open, by key. */
  pointFiles: Map<string, string>
}

/**
 * One session's inbox as it is now. A device can then name the files of its points, and `lastReadOf` says what waited
 * in it once it can no longer be read.
 */
export async function currentView(...input: Parameters<typeof readView>): Promise<CurrentView | null> {
  const [, binding] = input
  const changedAt = binding ? await fileChangedAt(binding) : null
  const current = await readView(...input)
  if (current) {
    keepPointFiles(current.pointFiles, current)
    await noteLastRead(current.binding, foundIn(current), changedAt)
  }

  return current
}

function foundIn({ session, view, openDialog, envelope }: CurrentView): Parameters<typeof noteLastRead>[1] {
  if (isReadFailed(view)) return null

  return {
    asks: summaryAskCount(session, view, openDialog ?? null, envelope.agent),
    prs: view.prs.count,
    isWorking: session.presence.isTurnRunning,
  }
}

async function readView(
  shownSince: number,
  binding: HostBinding | null = null,
  fresh = false,
  viewerId = '',
  preferences: ViewPreferences = NO_VIEW_PREFERENCES,
  opened = !fresh,
  others?: OtherSessions,
): Promise<CurrentView | null> {
  binding ??= await activeBinding()
  if (!binding) return null
  if (binding.source === 'codex') return desktopView(binding, shownSince, viewerId, preferences, opened, others)
  const terminal = await boundTerminal(binding, fresh)
  const session = binding.session
  const read = await readInbox(binding, fresh)
  if (
    read.envelope.terminal !== publishedTerminal(binding) ||
    read.envelope.sessionId !== session ||
    read.envelope.host !== terminal.status?.app
  )
    throw new UnreadableInbox({ cause: 'damaged', why: 'published session does not match terminal' })
  const clock = await agentClock(binding)
  const now = clock.reliable ? clock.now : read.envelope.writtenAt
  shownSince = Math.min(shownSince, now)
  const viewer = read.envelope.viewers?.[viewerId]
  const activeViewer = viewer && !viewer.released && viewer.expiresAt > now
  const holds = activeViewer
    ? {
        ...NO_HOLDS,
        replies: viewer.replies,
        ...(viewer.drafted !== undefined ? { drafted: viewer.drafted } : {}),
        shownSince: viewer.shownSince,
        listInput: viewer.listInput ?? null,
      }
    : { ...NO_HOLDS, shownSince }
  const projected = await projectInbox(
    binding,
    read.session,
    {
      sessionId: session,
      published: read.published,
      agent: read.envelope.agent,
      signInHost: read.signInHost,
      notTakingPresses: read.isNotTakingPresses
        ? notTakingPressesBanner(read.envelope.agent, read.envelope.host, session)
        : null,
      openDialog: read.openDialog,
      others,
      isReadFailed: read.isReadFailed,
      turnReadFailedAt: read.turnReadFailedAt,
      isSendHeld: read.isSendHeld,
      isTrimmed: read.isTrimmed,
      hooksTrust: isHooksTrust(read.envelope.hooksTrust) ? read.envelope.hooksTrust : null,
      otherMachine: binding.machine
        ? {
            name: binding.machine,
            projectFolder: read.projectFolder,
            recordsLookCopies: read.recordsLookCopies,
            canOpenFiles: true,
          }
        : null,
      name: terminalNamer(await listTerminals(binding), binding.source)(terminal),
      connected: terminal.state === 'live',
      waiting: terminal.status?.state === 'waiting',
      writtenAt: read.envelope.writtenAt,
      fetching: read.isFetchingPrs,
      reliable: clock.reliable,
      canPublish: clock.privateFiles,
      durable: process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && read.envelope.remoteProtocol === 2,
      actions:
        process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2'
          ? (read.envelope.remoteActions ?? LEGACY_REMOTE_ACTIONS)
          : REMOTE_ACTIONS,
    },
    now,
    holds,
    preferences,
  )
  return {
    ...projected,
    binding,
    projectFolder: read.projectFolder,
    canPublish: clock.reliable && clock.privateFiles,
    isClockKnown: clock.reliable,
    session: read.session,
    openDialog: read.openDialog,
    envelope: read.envelope,
  }
}

export function emptySnapshot(message = 'No agent session is connected.'): Snapshot & { prVersion: string } {
  return {
    points: NO_POINTS,
    banners: [],
    prVersion: '',
    foldPlans: [],
    foldVersion: '',
    sendLabel: ROW_COPY.send,
    discardLabel: ROW_COPY.discard,
    statusGoalHint: '',
    collapseInput: { ids: [], entries: [] },
    collapsed: [],
    collapses: [],
    session: '',
    name: UNNAMED_SESSION,
    connected: false,
    updatedAt: 0,
    serverNow: Date.now(),
    running: false,
    failure: message,
    fresh: false,
    statusError: '',
    asks: [],
    findings: [],
    askGroups: [],
    findingGroups: [],
    asksEmptyTitle: '',
    asksEmptyTitleEnd: '',
    asksEmptyHint: '',
    findsEmptyTitle: '',
    findsEmptyHint: '',
    prLines: [],
    projects: [],
    prNotice: '',
    prNoticeTone: '',
    prEmptyTitle: '',
    prEmptyHint: '',
    asksBadge: '',
    findsBadge: '',
    prsBadge: '',
    statusVersion: '',
    statusGoalId: 'goal',
    statusNameId: 'name',
    statusGoalKey: '',
    statusSubmitLabel: '',
    statusLabel: '',
    statusMark: '',
    statusMarkColor: '-exact-secondary-label',
    statusHasGoal: false,
    statusIsMet: false,
    statusSegments: [],
    statusBarLabel: '',
    statusNotes: [],
    ...NO_STEPS,
    statusSuggested: NO_SUGGESTED,
    statusHeadingActions: [],
    statusActions: [],
    statusTitle: '',
    statusDetail: '',
    statusRows: [],
    questionCount: 0,
    taskCount: 0,
  }
}
