import { homedir } from 'node:os'

import type { CallFailure, Child, Exchange, RecordedCallKind, Session } from '../../types'
import { checkVersion, SESSION_VERSION } from '../../core/domain/session-version'
import { emptySession, upgradeSession, NO_CALL_FAILURES } from '../../core/view/session-files'
import { diagnosticLines } from './diagnostics'
import { OUT_OF_VIEW } from './tab-views'
import type { TabInView } from './tab-views'
import { isPidRunning } from '../../node-host/pid'
import { sessionFileStore, statePath } from '../../node-host/session-state'
import { isShownTab } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import type { HooksTrust } from '../../core/view/hooks-trust'

/** A failed `codex exec` call as builds before `callFailures` saved it, with the fields each build added. */
type SavedModelFailure = {
  at: number
  cli: string
  code: number
  stderr: string
  signal?: string | null
  errorCode?: string | null
  timeoutMs?: number | null
  call?: RecordedCallKind['call'] | null
  reads?: RecordedCallKind['reads'] | null
  isRetry?: boolean | null
  elapsedMs?: number | null
}

/**
 * The call records of a state an earlier build saved: its saved failure in its call's record, the ledger's when it
 * named none. The failure reads as recovered when the session shows its call working since: for the ledger call, a
 * ledger that is not failed and no pending exchange that failed; for the Status call, no saved Status failure. That
 * build did not save when the call recovered, so `recoveredAt` is the failure's own time.
 */
function withSavedFailure(saved: Saved): Session['callFailures'] {
  const f = saved.lastModelFailure
  if (!f) return NO_CALL_FAILURES
  const call = f.call ?? 'ledger'
  const isLedgerFailing = saved.presence?.ledgerState === 'failed' || (saved.pending ?? []).some(p => p.failed)
  const isFailing = call === 'ledger' ? isLedgerFailing : Boolean(saved.overviewFailure)

  return { ...NO_CALL_FAILURES, [call]: { lastFailure: callFailureOf(f), recoveredAt: isFailing ? null : f.at } }
}

/** An earlier build's saved failure as the shared record. That build kept all of its stderr, so it is filtered here. */
function callFailureOf(f: SavedModelFailure): CallFailure {
  return {
    at: f.at,
    call: f.call ?? null,
    reads: f.reads ?? null,
    isRetry: f.isRetry ?? null,
    cause: f.code === 0 ? 'no-reply' : 'process',
    model: null,
    error: null,
    answerChars: null,
    ms: f.elapsedMs ?? null,
    process: {
      cli: f.cli,
      code: f.code,
      stderr: diagnosticLines(f.stderr),
      signal: f.signal ?? null,
      errorCode: f.errorCode ?? null,
      timeoutMs: f.timeoutMs ?? null,
    },
  }
}

export type SessionState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  draftGeneration?: number
  root: string
  /** The session's rollout file, from the latest hook input that named one. Null until a hook does. */
  transcriptPath: string | null
  home: string
  /** The codex binary the desktop app runs, as a hook's environment names it or the server found it. */
  cliPath: string | null
  tabSeenAt: number
  /** Whether the Inbox tab is in view, as `makeTabViews` takes it from what the page says. Codex only. */
  tabInViewAt: TabInView['tabInViewAt']
  tabCoveredApp: TabInView['tabCoveredApp']
  /** When the Inbox tab last had each Status subject row on screen in the look under way, by the row's id. Codex only. */
  lookRows: Record<string, number>
  /** The tab the Inbox tab last showed, from its latest view request. Codex only. */
  shownTab: ShownTab
  heard: Heard
  /**
   * The newest turn whose end the inbox has covered, by its turn id: its Stop ran, or an update was started to catch
   * up to it. A turn that ended after it in the rollout reached no Stop. Null when the inbox has covered none.
   */
  coveredTurn: string | null
  /** The prompts that no press and no other agent sent, oldest first, until a Stop reads what started their turns. */
  untaggedPrompts: UntaggedPrompt[]
  /**
   * The ledger and turns, from `openCatchUpKey`, when the tab's view last started a catch-up for a ledger that failed or
   * fell behind. The view starts another only once the ledger takes an answer or a turn starts. Null until one starts.
   */
  openCatchUpKey: string | null
  /**
   * The running turn's `herdr agent` commands, oldest first: each with when PreToolUse noted its delegates, and the
   * rows those delegates had before. Codex runs PreToolUse before a call is approved, so the rows of a command that
   * did not run go back to these.
   */
  delegateCalls: DelegateCall[]
  /**
   * The activity line of each of the running turn's shell calls that names `apply_patch`, by the call's `tool_use_id`.
   * Codex 0.175.0 and later also run the `apply_patch` hooks for a patch inside a shell call, after the shell call's
   * hooks, and name the shell call as `parent_tool_use_id`. The patch's `edited` lines then replace this line.
   */
  shellLines: Record<string, string>
  /**
   * Whether the person stopped the newest turn, or quit Codex during it, by the chat's log. What they press then waits
   * for their next message.
   */
  stopped?: true
  /** The messages the inbox keeps for a hook to give, by their delivery ids in `sent`. */
  kept?: string[]
  /** The kept messages a hook gave the agent, until the chat's log settles each. */
  handovers?: Handover[]
  /**
   * The newest report Herdr took from a hook or an update: its key from `herdrReportKey`, and its `seq`. Each runs in
   * its own process, so this is how a later one knows its report would change nothing.
   */
  herdrReport?: { key: string; seq: number }
  /**
   * Whether the inbox panel opened beside the session's Herdr app terminal, at the person's `$inbox` or at the first
   * question or task, so it opens on its own at most once per session.
   */
  herdrPanelOpened?: boolean
  /** When the session's last open at the first ask failed. Only a question or task that came after it tries again. */
  herdrPanelFailedAt?: number
  /**
   * The process id of the Inbox tab's server while it runs a PR fetch for this chat. The hooks and updates publish the
   * chat for the Herdr look from their own processes, so the server saves it for them. Codex only.
   */
  prFetchPid?: number
  /**
   * When the Inbox tab's server first failed to read, from the rollout, whether the running turn still runs. The hooks
   * and updates publish the chat for the Herdr look from their own processes, so the server saves it for them. Codex only.
   */
  turnReadFailedAt?: number
  /**
   * Why Codex does not run the inbox's hooks, from the server's last clear answer for this chat's folder. The hooks and
   * updates publish the chat for the Herdr look from their own processes, so the server saves it for them. A hook that
   * runs clears it, since Codex runs only the hooks it trusts. Codex only.
   */
  hooksTrust?: HooksTrust
  /**
   * When a hook, an update or the MCP server in Herdr last changed this state, in ms, and always above the change
   * before it. Each of their changes sets it, even one that changes nothing else. A report to a Herdr pane carries it as
   * `seq`, so Herdr drops a report of an earlier state that arrives after a later one. A session published for the
   * Herdr look carries it as its `writtenAt`.
   */
  writtenAt?: number
  /**
   * When `SessionEnd` ended this chat, or null while it runs. Every Codex process writes the chat's session summary on
   * each change, so the summary stays gone only while this is set. The next `SessionStart` clears it.
   */
  endedAt: number | null
}

/**
 * A message a hook gave the agent at `at`, during the turn `turnId`. `isBesidePrompt` marks one that went beside a prompt
 * the person typed after it, and `isAtTurnEnd` one that kept a turn from ending. Neither has its id in the text.
 */
export type Handover = {
  deliveryId: string
  turnId: string
  at: number
  isBesidePrompt?: true
  isAtTurnEnd?: true
}

/**
 * A prompt whose sender its hook does not name: the id of its Codex turn, the ledger turn it started, and the PRs it
 * names, absent when none.
 */
type UntaggedPrompt = { turnId: string; ledgerTurn: number; prs?: string[] }

type DelegateCall = { command: string; at: number; before: Child[] }

/**
 * Codex skips a hook
 * until the person trusts it, so a hook that never ran means items are missing.
 * Times are null until the hook first runs.
 */
export type Heard = {
  startAt: number | null
  promptAt: number | null
  prompts: number
  /** The turn ids UserPromptSubmit recorded last, oldest first. */
  promptTurns: string[]
  stopAt: number | null
  stops: number
  /** When Codex called a tool in a turn UserPromptSubmit did not record. */
  promptMissedAt: number | null
}

const NOTHING_HEARD: Heard = {
  startAt: null,
  promptAt: null,
  prompts: 0,
  promptTurns: [],
  stopAt: null,
  stops: 0,
  promptMissedAt: null,
}

export function emptyState(sessionId: string): SessionState {
  return {
    version: SESSION_VERSION,
    sessionId,
    root: '',
    transcriptPath: null,
    home: homedir(),
    cliPath: null,
    ...emptySession(),
    tabSeenAt: 0,
    ...OUT_OF_VIEW,
    lookRows: {},
    shownTab: 'needsYou',
    heard: NOTHING_HEARD,
    coveredTurn: null,
    untaggedPrompts: [],
    openCatchUpKey: null,
    delegateCalls: [],
    shellLines: {},
    endedAt: null,
  }
}

/** Whether a server saved a PR fetch for this chat and still runs. A server that quit mid-fetch leaves its id behind. */
export function isPrFetchRunning(s: SessionState): boolean {
  return s.prFetchPid !== undefined && isPidRunning(s.prFetchPid)
}

/** State an earlier build saved, with the keys it kept for session checks and the claim send-back. */
type Saved = Omit<Partial<SessionState>, 'turn' | 'pending' | 'sent'> & {
  besidePrompt?: { turnId: string; deliveryId?: string; deliveryIds?: string[] }
  lastModelFailure?: SavedModelFailure | null
  sent?: (Omit<SessionState['sent'][number], 'row' | 'queuedId' | 'pressedAt' | 'deliveryId'> &
    Partial<SessionState['sent'][number]>)[]
  checks?: unknown
  snapshots?: unknown
  recordedRuns?: unknown
  top?: unknown
  subagents?: unknown
  remoteViewers?: unknown
  /** The id of the newest turn with a prompt that no press and no other agent sent. */
  typedTurn?: string
  turn?: Partial<SessionState['turn']> & { sentBack?: unknown }
  pending?: { ex: Exchange & { checks?: unknown }; turnsStarted: number; failed?: true }[]
}

/** An earlier build saved what went beside the last prompt in a field of its own, and one delivery as `deliveryId`. */
const besidePromptOf = ({ turnId, deliveryId, deliveryIds }: NonNullable<Saved['besidePrompt']>): Handover[] =>
  (deliveryIds ?? (deliveryId === undefined ? [] : [deliveryId])).map(id => ({
    deliveryId: id,
    turnId,
    at: 0,
    isBesidePrompt: true,
  }))

/** State saved by an earlier build, with any field it lacks, and without the keys it no longer has. */
function upgraded(saved: Saved, sessionId: string): SessionState {
  checkVersion(saved)
  const base = emptyState(sessionId)
  const {
    lastModelFailure: _modelFailure,
    checks: _checks,
    snapshots: _snapshots,
    recordedRuns: _runs,
    top: _top,
    subagents: _subagents,
    remoteViewers: _viewers,
    typedTurn,
    besidePrompt,
    ...kept
  } = saved
  const { sentBack: _sentBack, ...turn } = saved.turn ?? {}
  // A file saved before the hooks kept this record came from hooks that ran, so it reads as heard.
  // Its turns were not recorded, so `promptAt` is set too: a tool call then falls back to the time rule.
  const heard: Heard = saved.heard
    ? { ...NOTHING_HEARD, ...saved.heard }
    : {
        ...NOTHING_HEARD,
        startAt: 0,
        promptAt: 0,
        prompts: saved.presence?.turnsStarted ?? 0,
        stops: saved.presence?.turnsStarted ?? 0,
      }

  const isTypedTurnRunning = (turn.person ?? null) !== null && heard.promptTurns.at(-1) === typedTurn

  return {
    ...base,
    ...kept,
    ...upgradeSession({
      ...kept,
      turn,
      pending: (saved.pending ?? []).map(({ ex: { checks: _exChecks, ...ex }, ...p }) => ({ ...p, ex })),
    }),
    ...(besidePrompt ? { handovers: [...(saved.handovers ?? []), ...besidePromptOf(besidePrompt)] } : {}),
    shownTab: isShownTab(saved.shownTab) ? saved.shownTab : base.shownTab,
    heard,
    ...(saved.callFailures ? {} : { callFailures: withSavedFailure(saved) }),
    untaggedPrompts:
      saved.untaggedPrompts ??
      (typedTurn !== undefined && isTypedTurnRunning
        ? [{ turnId: typedTurn, ledgerTurn: saved.ledger?.turn ?? 0 }]
        : []),
    coveredTurn: saved.coveredTurn !== undefined ? saved.coveredTurn : coveredBefore(heard, turn.person ?? null),
  }
}

/**
 * The newest turn a build that kept no `coveredTurn` covered: the turn of the last prompt it recorded, or the turn before
 * that while the last one's Stop has not run, since a Stop clears the recorded prompt.
 */
function coveredBefore(heard: Heard, person: string | null): string | null {
  return heard.promptTurns.at(person === null ? -1 : -2) ?? null
}

const store = sessionFileStore({ empty: emptyState, upgrade: upgraded })

export { statePath }
export const { readState, updateState, saveTyped, pruneSessions, useQuestionHistory, recordMatchesNow, sessionStore } =
  store
