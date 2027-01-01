import type { Run } from '../../core/domain/gh'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import type { HerdrOpened } from '../../core/remote/herdr-open'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import type { ActiveTurn } from '../../types'
import type { OnWrite } from './host'

/** What a hook run gets from the process that runs it. */
export type HookDeps = {
  dir: string
  env: NodeJS.ProcessEnv
  now: () => number
  run: Run
  /** The hook's parent process, where the search for the running codex starts. */
  parentPid: number
  /** Whether `codex exec resume` runs the hook. That rollout still names the chat's first, interactive run. */
  isInExecResume?: () => Promise<boolean>
  /** The Codex process that runs the prompt's turn. */
  turnRunner?: () => Promise<ActiveTurn['runner']>
  startUpdate: (sessionId: string) => void
  /** Starts the Status call a hook claimed for the running turn, in a process of its own. */
  startStatusRefresh: (sessionId: string) => void
  onWrite?: OnWrite
  /** What the session's start and end do to the Herdr app terminal it runs in. Undefined outside one. */
  herdrTerminal?: HerdrTerminal
  /** Opens the inbox panel beside the Codex CLI's Herdr app terminal, or focuses the one there, for the person's mention. */
  openPanel?: () => Promise<HerdrOpened>
  /** Removes the session's summary, which scoped inboxes list. Undefined when there is no state folder. */
  removeSummary?: (sessionId: string) => Promise<void>
  /** The session that started this one, when this is a delegate session, which the inbox text beside a prompt names. */
  delegate?: (sessionId: string) => Promise<DelegateRead>
}
