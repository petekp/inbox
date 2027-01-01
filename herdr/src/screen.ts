import type { BannerView } from '../../core/view/banners'
import { READING_TEXT, signInBanner } from '../../core/view/banners'
import { helpVersionText } from '../../core/view/help'
import { drawableView, undrawableView } from '../../core/view/session-view'
import { withDialogRow } from '../../core/view/dialog-row'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import type { SessionView, UndrawableView } from '../../core/view/session-view'
import {
  HERDR_SIZE_TEXT,
  OPEN_HERE_COMMAND,
  opensOwnInbox,
  TRIMMED_NOTE,
  UPDATE_PANEL_TEXT,
  WINDOWS_TEXT,
} from '../../core/view/degraded'
import type { UnreadableCause } from '../../core/view/degraded'
import { SETTLED_MS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import type { RowNote } from '../../types'
import type { Block } from './blocks'
import { chrome, tabBlocks, tabCells } from './draw'
import { rowWaits } from './tab-rows'
import type { RowWait } from '../../core/view/open-row'
import type { LookUi, NamedElsewhere, TabCell } from './draw'
import type { CoordinatorRows } from './draw-coordinator'
import type { ProjectRows } from './draw-project-list'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { Followed, PageFollowed } from './follow'
import { drawOuts } from './out'
import type { HeldRead, Unreachable } from './reads'
import { takesChoiceReply, takesRemoteResume } from '../../core/remote/remote-actions'
import { stopScreenOf } from './draw-stop'
import { pressReadingOf } from './draw-press-reading'
import { isHooksTrust } from '../../core/view/hooks-trust'
import type { KeepSteps } from './kept-steps'
import type { PressQueue } from './press-queue'
import { withReadShown } from './shown-press'
import { unreadableOf } from '../../core/remote/unreadable'

/** What the look shows in place of an inbox, as the case of the terminal it follows says. */
export type Message = { title: string; hint: string | null; isError: boolean }

type Screen =
  | { is: 'message'; message: Message }
  | {
      is: 'inbox'
      view: SessionView
      tabs: TabCell[]
      banners: BannerView[]
      /** Says the host left out older closed items, or null when the session is whole. */
      trimmedNote: string | null
      blocks: Block[]
      /** The tab's rows, in order, and whether each waits on the person. */
      waits: RowWait[]
    }

export const CODEX_ON_SHARED_DAEMON =
  "This Codex runs on a background server that all your Codex sessions share, so the inbox can't tell which terminal it's in. For now, start Codex with codex --no-daemon to see its inbox here."

const UNREACHABLE_HINT = 'Herdr gets no answer from the machine this agent runs on. The panel keeps trying.'

/**
 * The banner over a session whose machine stopped answering, as a failed update's, since the page shows the last
 * file the look read.
 */
const unreachableBanner = (u: Unreachable): BannerView => ({
  kind: 'update-failed',
  tone: 'warning',
  lead: `Can't reach ${u.machine}.`,
  body: 'This is what its agent last published. The panel keeps trying.',
})

const message = (title: string, hint: string | null, isError = false): Screen => ({
  is: 'message',
  message: { title, hint, isError },
})

/** What a page shows until the look knows which tab it opens on. */
export const READING_SCREEN = message(READING_TEXT, null)

function noInboxHint(followed: Extract<Followed, { is: 'no-inbox' }>): string {
  if (followed.isCodexOnSharedDaemon) return CODEX_ON_SHARED_DAEMON
  if (followed.program) return `${followed.program} runs here without the inbox.`
  return 'Start an agent with the inbox here to see its questions and findings.'
}

/** The message in place of an inbox the look cannot read, by `cause`, with what the person can do about it. */
function unreadableMessage(cause: UnreadableCause, agent: string | null): Screen {
  const openThere = opensOwnInbox(agent)
    ? `In the agent's terminal, type "${OPEN_HERE_COMMAND}" to open it there.`
    : 'To see what the agent needs, read its terminal.'
  switch (cause) {
    case 'too-large':
      return message('This inbox is too large to show here', `${HERDR_SIZE_TEXT}. ${openThere}`, true)
    case 'newer':
      return message('This panel is out of date', `The agent runs a newer inbox. ${UPDATE_PANEL_TEXT}`, true)
    case 'damaged':
      return message(
        "This inbox's file is damaged",
        'Send the agent a message, and it writes a new file after it replies.',
        true,
      )
    case 'read-failed':
      return message("Herdr couldn't read this inbox", `The panel keeps trying. ${openThere}`, true)
    case 'unsupported':
      return message("Can't read this inbox from here", `${WINDOWS_TEXT} ${openThere}`)
  }
}

/** The message for a terminal that shows no inbox, or for a session file the look could not use. */
function messageOf(followed: PageFollowed, read: HeldRead | null, unreachable: Unreachable | null): Screen | null {
  if (followed.is === 'no-terminal')
    return message('No terminal in this tab', 'Open an agent with the inbox in this tab to see it here.')
  if (followed.is === 'no-inbox' && followed.isCodexOnSharedDaemon === null) return message(READING_TEXT, null)
  if (followed.is === 'no-inbox') return message('No inbox in this terminal', noInboxHint(followed))
  if (followed.is === 'gone') return message('This session closed', 'Herdr no longer lists it.')
  if (followed.is === 'ended') return message('The session ended', 'This terminal is back at its shell.')
  if (unreachable !== null && read?.is !== 'read')
    return message(`Can't reach ${unreachable.machine}`, UNREACHABLE_HINT, true)
  if (read === null) return message(READING_TEXT, null)
  if (read.is === 'missing')
    return message('Waiting for the inbox', 'The agent publishes its inbox here after its next reply.')
  const cause = unreadableOf(read)?.cause ?? null
  if (cause !== null) return unreadableMessage(cause, followed.agent)

  return null
}

/**
 * The session's view at `now`, with the rows the look holds in place and the notes its presses left, as the shared
 * controller reads it. `machine` is the Herdr machine the session runs on, null for this computer.
 */
export const readView = (...[read, ...rest]: Parameters<typeof undrawableReadView>): SessionView =>
  drawableReadView(read, undrawableReadView(read, ...rest))

/** The first part of `readView`, which `drawableReadView` finishes. */
export const undrawableReadView = (
  read: Extract<ReadSession, { is: 'read' }>,
  now: number,
  holds: Holds,
  notes: Record<string, RowNote>,
  machine: string | null,
): UndrawableView =>
  undrawableView(
    read.session,
    now,
    SETTLED_MS,
    holds,
    notes,
    false,
    {
      ...NO_SYNC_INPUTS,
      isReadFailed: read.isReadFailed,
      isFetchingPrs: read.isFetchingPrs,
      turnReadFailedAt: read.turnReadFailedAt,
      openDialog: read.openDialog?.kind ?? null,
    },
    machine === null
      ? null
      : {
          name: machine,
          projectFolder: read.projectFolder,
          recordsLookCopies: read.recordsLookCopies,
          canOpenFiles: true,
        },
    read.published,
  )

export const drawableReadView = (read: Extract<ReadSession, { is: 'read' }>, undrawable: UndrawableView): SessionView =>
  withDialogRow(drawableView(undrawable), read.openDialog, read.envelope.agent)

/**
 * What the look holds besides the session: the view of its read, or null before a read, when it began showing the
 * session, the collapses it drew before the session shows them, and its presses with the lines they left.
 */
type LookPresses = {
  view: SessionView | null
  shownSince: number | null
  collapsed?: (view: SessionView) => string[]
  queue: Pick<PressQueue, 'outs' | 'shown' | 'lines' | 'copies'>
  /** The result of a press whose row the tab no longer shows, while it shows. */
  pressNote?: { text: string; isError: boolean } | null
  /** Since when the session's machine has not answered, or null while it answers. */
  unreachable?: Unreachable | null
  /** The rows of the sessions the page's session runs, or null when it runs none. */
  under?: CoordinatorRows | null
  /** The list of the person's projects, or null on a tab that draws none. */
  projects?: ProjectRows | null
  named?: NamedElsewhere
  keepSteps?: KeepSteps | null
}

/** The host's inbox build as Help names it, or null when its file says none. */
export const helpVersionOf = (read: Extract<ReadSession, { is: 'read' }> | null): string | null =>
  read?.envelope.version ? helpVersionText(read.envelope.version, read.envelope.isNextBuild === true) : null

/** What the look draws now for the terminal it follows, with the session it read for it. */
export function screenOf(
  followed: PageFollowed,
  read: HeldRead | null,
  ui: LookUi,
  o: { now: number } & LookPresses,
): Screen {
  const unreachable = o.unreachable ?? null
  const shown = messageOf(followed, read, unreachable)
  const raw = o.view
  if (shown !== null || read?.is !== 'read' || raw === null) return shown ?? message(READING_TEXT, null)
  const view = o.collapsed ? { ...raw, collapsed: o.collapsed(raw) } : raw
  const under = o.under ?? null
  const screen = {
    view,
    agent: read.envelope.agent,
    now: o.now,
    shownSince: o.shownSince ?? o.now,
    isGhMissing: read.session.prViews.isGhMissing === true,
    isFetchingPrs: read.isFetchingPrs,
    isSendHeld: read.isSendHeld,
    stop: stopScreenOf(read),
    canContinue: takesRemoteResume(read.session, read.envelope.remoteActions),
    canChangeChoices: takesChoiceReply(read.envelope.remoteActions),
    remoteActions: read.envelope.remoteActions ?? [],
    prPresses: o.queue,
    signIn: signInBanner(read.session.stop, read.signInHost),
    hooksTrust: isHooksTrust(read.envelope.hooksTrust) ? read.envelope.hooksTrust : null,
    pressNote: o.pressNote ?? null,
    pressReading: pressReadingOf(read, o.queue.copies),
    session: withReadShown(read, o.queue.shown).session,
    under,
    projects: o.projects ?? null,
    named: o.named,
    keepSteps: o.keepSteps ?? null,
  }

  const parts = chrome(screen, ui.tab)

  return {
    is: 'inbox',
    view,
    tabs: tabCells(view, under, ui.tab),
    ...parts,
    banners: unreachable === null ? parts.banners : [unreachableBanner(unreachable), ...parts.banners],
    trimmedNote: read.isTrimmed ? TRIMMED_NOTE : null,
    blocks: drawOuts(tabBlocks(screen, ui), o.queue.outs, o.queue.lines),
    waits: rowWaits(screen, ui),
  }
}
