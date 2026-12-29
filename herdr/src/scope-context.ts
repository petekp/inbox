import type { HereIo } from './run-here'

/** The parts of the look's context that its lists, its session pages and their presses use. */
export type ScopeContext = {
  notify(): void
  sleep(ms: number): Promise<unknown>
  spawn(body: (cx: ScopeContext) => Promise<void>): unknown
  /** As `PaneContext` says. */
  startTask(body: (cx: ScopeContext) => Promise<void>, refused: (reason: string, later?: ScopeContext) => void): void
  write_to_clipboard(text: string): void
  timer: {
    after(ms: number, fn: (cx: ScopeContext) => void): { cancel(): void }
    every(ms: number, fn: (cx: ScopeContext) => void): unknown
  }
}

/** What a press's opens run with, for a session's project folder, the machine its host runs on and the task's `cx`. */
export type HereIoOf = (projectFolder: string | null, machine: string | null, cx: ScopeContext) => HereIo

/** What the look's host does for the look's buttons: focus a terminal, run opens here, and `isAll` for an Option-click. */
export type HostActions = { focusTerminal?: (terminal: string) => void; hereIo?: HereIoOf; isAll?: boolean }
