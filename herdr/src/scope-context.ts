import type { ReadClock } from './place'
import type { HereIo } from './run-here'

export type ScopeContext = ReadClock & {
  notify(): void
  spawn(body: (cx: ScopeContext) => Promise<void>): unknown
  timer: { every(ms: number, fn: (cx: ScopeContext) => void): unknown }
}

/** What a press's opens run with, for a session's project folder and the machine its host runs on. */
type HereIoOf = (projectFolder: string | null, machine: string | null) => HereIo

/** What the look's host does for the look's buttons: focus a terminal, run opens here, and `isAll` for an Option-click. */
export type HostActions = { focusTerminal?: (terminal: string) => void; hereIo?: HereIoOf; isAll?: boolean }
