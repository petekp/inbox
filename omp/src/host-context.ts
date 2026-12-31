import type { herdrReporter } from '../../core/remote/herdr'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import type { PrShared } from '../../core/domain/pr-fetch'
import type { Run } from '../../core/domain/gh'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import type { SessionHost } from '../../core/runtime/session-host'
import type { prFetchTracker } from '../../core/runtime/host-prs'
import type { ShownTab } from '../../core/view/tabs'
import type { UiState } from '../../core/view/ui-controller-types'
import type { OmpState } from './state'
import type { HostDeps } from './host'
import type { OmpPresses } from './host-presses'
import type { PressOutcomes } from '../../core/remote/session-summary'
import type { InboxModel } from './panel'
import type { ServerTool } from './tool-words'
import type { Dialog } from '../../types'

/** The slice of omp's extension context the handlers read. */
export type OmpContext = {
  hasUI: boolean
  cwd: string
  sessionManager: { getSessionId(): string; getBranch(): readonly unknown[] }
  setTimeout(callback: () => void, ms: number): unknown
  clearTimer?(handle: unknown): void
  getAsyncJobSnapshot?(): {
    running: readonly { id: string; command?: string }[]
    delivery: { queued: number; delivering: boolean }
  } | null
}

/**
 * The command of each background job that still runs. Null stands for a subagent, a result omp has yet to give the agent,
 * and a job outside `lastingJobs`, whose deadline ends it and gives the agent its result.
 */
export function runningCommands(ctx: OmpContext, lastingJobs: ReadonlySet<string>): (string | null)[] {
  const jobs = ctx.getAsyncJobSnapshot?.()
  const isResultComing = jobs?.delivery.queued !== 0 || jobs.delivery.delivering
  if (!jobs || isResultComing || jobs.running.length === 0) return [null]

  return jobs.running.map(job => (lastingJobs.has(job.id) ? (job.command ?? null) : null))
}

export type Memory = {
  isGhMissing: boolean
  /** What every session of this omp shares about GitHub: views read lately, and the last limit error. */
  prShared: PrShared
  /** The session omp shows now. Only it reports to the pane. */
  shownId: string | null
  session: AbortController
  /** The session the main agent runs. A `task:subagent:*` frame names no session, and only the main agent's own subagents send one here. */
  framesFor: string | null
  /** The working folder of the session omp shows, read when asked, which its presses open paths against. */
  shownCwd: (() => string) | null
  /** Why this omp could not install or update the inbox's Herdr mod at its start, or null. */
  herdrModFailure: string | null
  /** The question before omp installs the inbox's Herdr mod, while it shows. */
  herdrAsk: HerdrAsk | null
}

export type HostContext = {
  deps: HostDeps
  dir: string
  /** The open panels, with the tab each shows. */
  openPanels: Map<string, ShownTab>
  /**
   * The dialogs each session's agent has open, by session id, in the order they started: its ask dialogs and the tool
   * approvals omp waits on. The first one leads the band and the Herdr look.
   */
  openDialogs: Map<string, Dialog[]>
  /** The ids of the background jobs the agent started with no deadline. */
  lastingJobs: Set<string>
  /** Each session's panel state from the shared controller, by session id. A panel starts from it when it opens. */
  uiStates: Map<string, UiState>
  prepared: Set<string>
  prFetches: ReturnType<typeof prFetchTracker>
  listeners: Map<string, Set<() => void>>
  reportToHerdr: ReturnType<typeof herdrReporter>
  /** Says why Herdr's labels or published file did not change. */
  logHerdr: (text: string) => void
  /** Follows the presses the Herdr look and scoped inboxes write for the session omp shows. */
  presses: OmpPresses
  /** The outcomes of the presses from scoped inboxes this omp applied, which each summary write carries. */
  pressOutcomes: PressOutcomes
  run: Run
  delegate(sessionId: string): Promise<DelegateRead>
  memory: Memory
  sendToAgent(ctx: OmpContext, text: string): Promise<string | null>
  askFor(ctx: OmpContext, id: string): SessionHost<OmpState>['ask']
  /** The server and the name there of a tool a connected server gives, or null for any other tool. */
  serverToolOf(tool: string): ServerTool | null
  /** The names of the commands extensions, prompts and skills add to omp. */
  commandNames(): string[]
  dropTools(): Promise<void>
  showBand(ctx: OmpContext): void
  inboxModelOf(ctx: OmpContext): InboxModel
  /** Tells the agent `notes` at its next turn, out of the person's view. */
  sendNotes(notes: string[]): void
}

/** Whether omp says `ctx` is a subagent's. An older omp gives an extension no `ctx.agent`, so the read is guarded. */
export const isSubagent = (ctx: OmpContext): boolean => (ctx as { agent?: { kind?: unknown } }).agent?.kind === 'sub'

/**
 * True for a session nobody watches: a subagent, or a main session run without a UI, such as print mode. An omp that
 * gives no `ctx.agent` starts a subagent with no UI.
 */
export const isUnattended = (ctx: OmpContext): boolean => isSubagent(ctx) || !ctx.hasUI

export const sessionIdOf = (ctx: OmpContext) => ctx.sessionManager.getSessionId()

/** omp retargets the same session manager before notifying extensions of a switch. */
export function sessionOwner(ctx: OmpContext, memory: Memory) {
  const id = sessionIdOf(ctx)
  const { signal } = memory.session
  const isCurrent = () =>
    !signal.aborted && sessionIdOf(ctx) === id && (memory.shownId === null || memory.shownId === id)

  return { id, signal, isCurrent }
}

/**
 * Whether an `agent_end` ends a loop that omp follows with another loop of the same run by itself, such as a retry.
 * omp 19.2 also marks a loop `willContinue` when it waits on outside work, such as a background job, and then adds
 * `awaitingAsyncWork`. The agent has answered by then, so that loop ends the turn, and the work's result starts the next.
 */
export const isRunContinuing = (event: { willContinue?: boolean; awaitingAsyncWork?: boolean }) =>
  event.willContinue === true && event.awaitingAsyncWork !== true
