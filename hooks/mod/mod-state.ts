import type { RenderSurface, Timer } from 'claude-code'
import type { PendingUndoScroll } from '../pane/pane-selection'
import type { DemoSent } from '../../core/runtime/press-effects'
import type { ModLook } from '../../core/view/rows'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import type { PressReads } from '../../core/remote/press-reads'
import type { UiState } from '../../core/view/ui-controller-types'
import type { DrawnVersions } from '../../core/view/press-preconditions'
import type { Owner } from './mod-sessions'
import type { ShownClient } from '../pane/held-clients'
import { memoryViewerStores } from '../../core/runtime/remote-viewers'
import type { Resumed } from '../../core/view/banners'
import { resumeNote, type UnsavedResume } from '../../core/view/scoped-resume'

class PaneState {
  /** The shared controller's events run one batch at a time, each on the state the last batch saved. */
  uiQueue: Promise<void> = Promise.resolve()
  /** The one timer the controller asks for. `isRead` when the view changes then, not only a drawn frame. */
  uiWake: { at: number; isRead: boolean; timer: Timer } | null = null
  /** The save of what the person typed that is due, or null. */
  typedSave: Timer | null = null
  desktopSave?: Promise<void>
  desktopSaveAgain = false
  /** The terminal look draws the pane, so the timer keeps its frames and steps while desktop draws beside it. */
  drawsTerminal = false
  /** The terminal drew the last frame. A frame due before then waits for that render, so no frame supersedes it. */
  isTerminalFrameLanded = false
  /** The pane was asked to open and the controller has not heard yet, so a render draws the open's move. */
  isOpenUnheard = false
  /** The pane was asked to open and waits undrawn, so its first render tells the controller that it opened. */
  isOpenWaiting = false
  /** When the desktop pane last said that the app shows it, or null before it has. */
  seenAt: number | null = null
  /** When the desktop pane went out of sight, until the controller has heard that it is back. */
  returnedFrom: number | null = null
  /** How many of the desktop pane's posts were due since the last one, counted on the mod's own timer. */
  missedPosts = 0
  sightTimer: Timer | null = null
  /** The load revision of a conversation still loading. Until it ends, the controller sees the pane closed. */
  loadingRevision: number | null = null
  /**
   * The row versions and PR heads of the view the pane last painted, and the conversation it painted. The controller's
   * view is read again for each event, so a press in that conversation checks against these, which are what the person
   * saw.
   */
  paintedVersions: { owner: Owner; versions: DrawnVersions } | null = null
  /** The last list input, kept out of the saved state so a pointer move writes nothing and redraws nothing. */
  listInput: UiState['listInput'] = null
  /**
   * The controller's `choiceLines`, kept out of the saved state as `listInput` is, since no look draws them. Null while
   * those in the saved state stand, as after a load.
   */
  choiceLines: { lines: UiState['choiceLines'] } | null = null
  /**
   * The lowest id the next press may take. `$.state` starts over on `/clear`, `/resume` and `/branch`, and this does
   * not, so a late answer from the conversation left never matches a press in the next.
   */
  nextPressId = 1
  /**
   * The states of other conversations this process showed that hold a draft or a sent reply, by conversation id. The
   * engine keeps plugin state per session, and `/clear` starts a new one, so they live here.
   */
  keptUi: Record<string, { ui: UiState; shownAt: number }> = {}
  /** The sample's sent messages, by the controller's press id, which the stand-in agent answers when it is due. */
  demoSends = new Map<number, DemoSent>()
  isInlinePane = false
  isInlineTerminalPane = false
  terminalInlineSize: string | null = null
  inlineSize: string | null = null
  pendingUndoScroll: PendingUndoScroll | null = null
  undoScrollRevision = 0
  /** The desktop app gives a field opened by a press the keys only through `$.ui.focus`, once the field is drawn. */
  focusedKey: string | null = null
  focusHint: string | null = null
  paneLook: ModLook = 'terminal'
  /** The choices the agent made alone that were in view at each surface's last draw, for the surfaces that show the pane. */
  choicesInView = new Map<RenderSurface, readonly string[]>()
  paneClosesOnEscape = true
  /** The keys of the desktop Clients that have posted since they were drawn, which draw themselves (`client-copy.tsx`). */
  runningClients = new Set<string>()
  /** The props each drawn title and links Client last drew with, by key, which a row settled with Undo keeps running. */
  shownClients = new Map<string, ShownClient>()
  /** Each desktop Send that waits for the pane to draw without its row's field, by row id. */
  fieldLeaves = new Map<string, (() => void)[]>()
  /** The row whose field opened while the keys stayed elsewhere, as over text in the prompt. */
  fieldWithoutKeys: string | null = null
  herdrCheckTimer: Timer | null = null
  /** The inline terminal pane's draws, so only the last of a burst draws once more to read the window's offset. */
  railDraws = 0
  isRailRedraw = false
}

export const paneState = new PaneState()

export function cancelUndoScroll(): number {
  paneState.pendingUndoScroll = null
  return ++paneState.undoScrollRevision
}
export function suspendUndoReveal(): number {
  if (paneState.pendingUndoScroll) paneState.pendingUndoScroll.revealUndo = false
  return ++paneState.undoScrollRevision
}

class SessionState {
  /** The conversation whose first prompt has had the Status's head and open subjects carried beside it. */
  carriedFor: string | null = null
  /** A fork can inherit the last conversation even after its writable owner is gone. */
  ended: { id: string; reason: string } | null = null
  stepTexts: string[] = []
  /** True while session.state reports that Claude Code waits on a permission dialog. */
  isAskingPermission = false
  /** True once a dialog row closed, until session.state reports a permission dialog again. */
  isPermissionAnswered = false
  turnBox: string | null = null
  isDialogDismissed = false
  /** The commands the running turn started in the background, by task id, until each ends. */
  readonly turnCommands = new Map<string, string>()
  loadRevision = 0
  /** From turn-on, /clear or /resume until that conversation's saved rows are loaded. */
  isConversationLoading = true
  applyingConversation: Promise<void> = Promise.resolve()
  isReadingAgain = false
  /**
   * Why the last Resume press could not be saved, for the stop that began at `stopAt` after `turnsStarted` turns, until
   * the next Resume press or load.
   */
  resumeFailure: (UnsavedResume & { turnsStarted: number }) | null = null
  /** From the person's stop until they type in the session, while Claude Code holds every message the mod sends. */
  isSendHeld = false
  /** How many prompt.submit hooks run now. Claude Code refuses a prompt.submit made inside one, so held messages wait for the turn's end. */
  promptHooksRunning = 0
  saving: Promise<void> = Promise.resolve()
  /** How many changes went to a saved session that is not drawn, so a load can tell its read is out of date. */
  savedWrites = 0
  shellCommand: string | null = null
  /** The slash command whose output row comes next. Claude Code stores both rows once the command ends. */
  slashCommand: string | null = null
}

export const sessionState = new SessionState()

/**
 * The note under a stop's Resume, as `resumeNote` says, with the press this process could not save while no turn has
 * started since.
 */
export function resumeNoteHere(stopAt: number, turnsStarted: number, resumed: Resumed): ReturnType<typeof resumeNote> {
  const local = sessionState.resumeFailure
  return resumeNote(stopAt, resumed, local?.turnsStarted === turnsStarted ? local : null)
}

export function resetTurn() {
  sessionState.stepTexts = []
  sessionState.turnBox = null
  sessionState.isDialogDismissed = false
  sessionState.turnCommands.clear()
}

class ModState {
  isOn = false
  turningOn: Promise<void> | null = null
  intervals: Timer[] = []
  queue: Promise<void> = Promise.resolve()
  toolsRefused = false
  version: string | null = null
  /** The Claude Code release the session runs, such as `2.1.337`, or '' when it cannot be told. */
  engineRelease = ''
  /** Whether the installed copy holds `NEXT_BUILD_MARK`, which adds "next" to the version label and keeps Status call records. */
  isNextBuild = false
  /** Where a next build keeps its Status call records, or null on a release build. */
  statusRecordsFolder: string | null = null
  fetchingPrs: Promise<void> = Promise.resolve()
  /** The ask of the fetch that runs next, or null when none waits. A second ask joins it. */
  nextFetch: { findsBranchPr: boolean; isPress: boolean } | null = null
  /** Whether a PR fetch runs now. The poll reads this, since the saved `prViews.isFetching` stays set when the save that clears it fails. */
  isFetchingPrsNow = false
  prFetchEndedAt: number | undefined
  /** Stops following the presses the Herdr look writes, in a Herdr app terminal. */
  stopHerdrPresses: (() => void) | null = null
  /** When the mod last read the Herdr look's presses, from when it turned on. */
  herdrReads: PressReads | null = null
  /** Stops following the presses scoped inboxes write. */
  stopLocalPresses: (() => void) | null = null
  /** Why the last turn-on could not install or update the inbox's Herdr mod, or null. */
  herdrModFailure: string | null = null
  /** The question before the mod installs the inbox's Herdr mod, while it shows. */
  herdrAsk: HerdrAsk | null = null
}

export const mod = new ModState()

/** The viewer leases of the Herdr looks that show a session this process publishes, kept out of the saved session. */
export const viewerLeases = memoryViewerStores()
