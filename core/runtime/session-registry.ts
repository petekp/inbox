import type { ClientId } from '../domain/client-features'

/**
 * What a host of an earlier build said about one of its sessions, in `<state>/registry/<host>-<id>.json`. Hosts now write
 * a session summary instead, and remove their session's entry. A reader lists an entry for a session with no summary.
 * An entry whose `pid` no longer runs is for a session that ended.
 */
export type RegistryEntry = {
  format: 1
  host: ClientId
  sessionId: string
  agent: string
  /** Null until a host names a source for a session's title. */
  title: null
  projectFolder: string | null
  pid: number
  startedAt: number
  writtenAt: number
  isTurnRunning: boolean
  counts: { needsYou: number; findings: number; prs: number }
  version: string | null
  /** The Herdr app terminal the session runs in, or null outside one. */
  herdr: { terminal: string; appHome: string | null } | null
}

/** The file calls the local state folder's readers and writers make. */
export type RegistryFiles = {
  /** The file names in `folder`, or none when it does not exist. */
  list(folder: string): Promise<string[]>
  /** The file's text, or null when it does not exist. */
  read(path: string): Promise<string | null>
  /** Writes a new file at `path` that only its owner can read, first making its folder, owner-only, when it is missing. */
  write(path: string, text: string): Promise<void>
  /** Moves the file at `from` over the one at `to` in one step. */
  move(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  /** The pids among `pids` whose process runs, or null when that cannot be told. */
  livePids(pids: number[]): Promise<ReadonlySet<number> | null>
  log(text: string): void
}
