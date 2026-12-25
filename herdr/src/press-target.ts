import type { Precondition } from '../../core/domain/preconditions'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { Holds } from '../../core/view/timing'

/** Where a press goes: its session, the terminal that session's file names, and what the press file carries. */
export type PressTarget = {
  appHome: string
  sessionId: string
  terminal: string
  view: SessionView
  holds: Holds
  projectFolder: string | null
  /** The machine the session's host runs on, null for this computer. */
  machine: string | null
  /** What the host checks before it applies the press, from the view the look drew. */
  when: Precondition[]
  agent: string
  /** Whether the host had stopped reading its press folder when it last published. */
  isNotTakingPresses: boolean
}

/** Why a press has no session to go to, in the words its row reads after "Not sent:". */
export type NoTarget = { refusal: string }

/** The parts of a press target the session's last publish gives. */
export const readTarget = (read: Extract<ReadSession, { is: 'read' }>) => ({
  terminal: read.envelope.terminal,
  projectFolder: read.projectFolder,
  agent: read.envelope.agent,
  isNotTakingPresses: read.isNotTakingPresses,
})
