import { checkVersion, SESSION_VERSION } from '../../core/domain/session-version'
import { emptySession, upgradeSession } from '../../core/view/session-files'
import type { SavedSession } from '../../core/view/session-files'
import type { ShownTab } from '../../core/view/tabs'
import type { Session } from '../../types'
import { sessionFileStore } from '../../node-host/session-state'
import type { HeldMessage } from './deliver'
import type { TerminalStatus } from './terminal-status'

/** One root conversation's state. A subagent's conversation shares its root's. */
export type AgyState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** Press messages waiting for the running turn to end or the open dialog to close, oldest first. */
  held: HeldMessage[]
  /** The agy process's last terminal status, with Herdr's time, and the pid `hc get` read as the foreground program. */
  terminal: { status: TerminalStatus; foregroundPid: number | null } | null
  /**
   * Herdr's times for the running turn, so a terminal status compares on Herdr's clock, never the hooks'. `preHookWorkingAt`
   * is when Herdr showed agy working before the turn's PreInvocation hook ran, and `startedAt` when the turn began.
   */
  terminalTurn: { preHookWorkingAt: number | null; startedAt: number | null } | null
  /** The transcript steps the inbox last saw, so a resume that finds more marks the ledger behind. */
  lastStepCount: number | null
  /** When the terminal showed the running turn done or failed while its Stop has not come, and the failure's message. */
  stopAwaited: { since: number; error: string | null } | null
  /** agy's dialog that waits on the person, or null. A sign-in dialog shows as a stop, not here. */
  openDialog: { kind: 'permission' | 'question'; text: string; since: number } | null
  /** When a blocked sign-in status began, while it is not yet shown. */
  signInSince: number | null
  /**
   * When agy went idle after showing a reply, as `/clear` does when it starts a new conversation without a hook, and as
   * the first key of a draft does, until a hook names the conversation again. Press messages wait meanwhile when the
   * server cannot read which conversation agy holds open, so none is typed into a conversation the inbox does not know.
   */
  conversationUnknownSince: number | null
  /** The folder agy runs in, from the hook payload's `cwd`. */
  root: string | null
  /** agy's `transcript_full.jsonl` for the root conversation, from the hook payload. */
  transcriptPath: string | null
  /** The agy binary the hooks ran under, which the update process's model call runs. */
  agyPath: string | null
  /** When the session's agy process ended, or `/clear` left the conversation. */
  endedAt: number | null
  /** When the state was last saved, which the session summary reads. */
  writtenAt?: number
  /** The last Herdr report's key and sequence, so a save with nothing new reports nothing. */
  herdrReport?: { key: string; seq: number }
  /**
   * Whether the inbox panel opened beside the session's Herdr app terminal, at the person's `/inbox` or at the first
   * question or task, so it opens on its own at most once per session.
   */
  herdrPanelOpened?: boolean
  /** When the session's last open at the first ask failed. Only a question or task that came after it tries again. */
  herdrPanelFailedAt?: number
  /** The process fetching the session's PRs, while one does. */
  prFetchPid?: number
  /** The step index of the last compaction checkpoint after which the inbox sent the open items again. */
  compactionCheckpoint?: number
  /** When the Antigravity desktop app's Inbox side pane last polled this conversation. */
  tabSeenAt: number
  /** Whether the first question or task opened Inbox in Antigravity.app's side pane, so it opens at most once. */
  sidePaneOpened?: boolean
  /** The tab the Antigravity desktop app's Inbox side pane last reported showing. */
  shownTab: ShownTab
  /** Status subject rows shown on screen since the last look end in the desktop side pane. */
  lookRows: Record<string, number>
  /** The activation process identity (`<pid>-<start>`) that owns the currently running turn, if any. */
  turnProcess?: string
  /** Whether the running turn is the person's `/inbox` in Antigravity.app, which the session keeps no record of. */
  isCommandTurn?: boolean
  /** The transcript step the last turn began at, from its hook's `initialNumSteps`, if known. */
  turnStartStep?: number
}

const AGY_FIELDS = {
  held: [],
  terminal: null,
  terminalTurn: null,
  lastStepCount: null,
  stopAwaited: null,
  openDialog: null,
  signInSince: null,
  conversationUnknownSince: null,
  root: null,
  transcriptPath: null,
  agyPath: null,
  endedAt: null,
  tabSeenAt: 0,
  shownTab: 'overview' as ShownTab,
  lookRows: {},
} satisfies Partial<AgyState>

export function emptyAgyState(sessionId: string): AgyState {
  return { version: SESSION_VERSION, sessionId, ...emptySession(), ...AGY_FIELDS }
}

type Saved = SavedSession & Partial<Omit<AgyState, keyof Session>>

function upgraded(saved: Saved, sessionId: string): AgyState {
  checkVersion(saved)

  return {
    ...AGY_FIELDS,
    ...saved,
    version: SESSION_VERSION,
    sessionId,
    ...upgradeSession(saved),
  }
}

/** The saved states, one file per root conversation id. */
export const agyStore = sessionFileStore<AgyState, Saved>({ empty: emptyAgyState, upgrade: upgraded })
