import type { ClientId } from '../domain/client-features'
import { REMOTE_PRESS_EXPIRY_MS } from '../domain/preconditions'
import { topologyFromEnv } from '../domain/session-role'
import { sessionKeyOf } from '../domain/session-tree'
import type { LocalPressOutcome } from '../domain/session-tree'
import type { OpenDialog } from '../view/dialog-row'
import type { SessionView } from '../view/session-view'
import { isSessionFile, sessionFile } from '../view/session-files'
import type { Session } from '../../types'
import {
  localPressFolder,
  localSummariesFolder,
  localSummaryPath,
  readLocalSummary,
  removeSummaryIfUnchanged,
  writeLocalSummary,
} from './local-provider'
import { sessionSummaryOf } from './summary'

/** The file calls a summary write makes. */
export type SummaryFiles = {
  /** The file names in `folder`, or none when it does not exist. */
  list(folder: string): Promise<string[]>
  /** The file's text, or null when it does not exist. */
  read(path: string): Promise<string | null>
  /** Writes a new file at `path` that only its owner can read, first making its folder, owner-only, when it is missing. */
  write(path: string, text: string): Promise<void>
  /** Moves the file at `from` over the one at `to` in one step. */
  move(from: string, to: string): Promise<void>
  /**
   * Moves the file at `from` to `to` unless a file is at `to`, checking and placing it in one step. Resolves false,
   * leaving both, when one is.
   */
  moveNoReplace(from: string, to: string): Promise<boolean>
  /** Removes each file of `paths`. A file that is not there counts as removed. */
  removeFiles(paths: readonly string[]): Promise<void>
  /** Removes `folder` when it is empty. */
  removeEmptyFolder(folder: string): Promise<void>
  /** The pids among `pids` whose process runs, or null when that cannot be told. */
  livePids(pids: number[]): Promise<ReadonlySet<number> | null>
  log(text: string): void
}

/** What a host knows about a session beyond its saved state. */
type SummarySource = {
  client: ClientId
  sessionId: string
  agent: string
  projectFolder: string | null
  /** The presses another inbox may make, as the host's Herdr publish lists them. */
  remoteActions: readonly string[]
  openDialog: OpenDialog | null
  /** The host's environment, whose `INBOX_PARENT` and `INBOX_ROLE` place the session in a fleet. */
  env: Readonly<Record<string, string | undefined>>
}

/** The newest outcomes a host keeps for each session, as a summary carries them. */
const KEPT_OUTCOMES = 16

/** The outcomes of the presses from other inboxes that this process applied, newest `KEPT_OUTCOMES` per session. */
export type PressOutcomes = {
  of(sessionId: string): Readonly<Record<string, LocalPressOutcome>>
  add(sessionId: string, pressId: string, outcome: LocalPressOutcome): void
}

const newest = (outcomes: Record<string, LocalPressOutcome>) =>
  Object.fromEntries(
    Object.entries(outcomes)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, KEPT_OUTCOMES),
  )

export function pressOutcomeMap(): PressOutcomes {
  const bySession = new Map<string, Record<string, LocalPressOutcome>>()

  return {
    of: sessionId => bySession.get(sessionId) ?? {},
    add: (sessionId, pressId, outcome) =>
      void bySession.set(sessionId, newest({ ...bySession.get(sessionId), [pressId]: outcome })),
  }
}

/** When a press file was made, from the time its name starts with, or null when it starts with none. */
function pressTime(name: string): number | null {
  const at = Number(/^(\d{1,15})-/.exec(name)?.[1])

  return Number.isSafeInteger(at) ? at : null
}

/**
 * Whether a host is applying one of the session's presses whose outcome `outcomes` lacks: a taken press file under two
 * minutes old. A summary written then would show the press file gone with no outcome, which reads as unconfirmed.
 */
async function isPressUnsettled(
  files: SummaryFiles,
  stateFolder: string,
  sessionId: string,
  outcomes: Readonly<Record<string, LocalPressOutcome>>,
  now: number,
): Promise<boolean> {
  const names = await files.list(localPressFolder(stateFolder, sessionId))

  return names.some(name => {
    const id = name.slice(0, Math.max(0, name.indexOf('.json')))
    const at = pressTime(name)
    return name.endsWith('.taken') && at !== null && now - at < REMOTE_PRESS_EXPIRY_MS && !Object.hasOwn(outcomes, id)
  })
}

/**
 * Writes the summary of `source`'s session, which a scoped inbox lists, when it differs from the saved one besides
 * `writtenAt`, and after a write removes the same client's summaries whose process has ended. `pid` is the process whose exit ends
 * the session; null keeps the saved one, and writes nothing when there is none. The summary carries the saved press
 * outcomes and `outcomes`, newest first. It writes nothing while a press is applied whose outcome is not known yet. A
 * failure is logged. Resolves true when it wrote a summary that names `pid` over one that named another process or
 * none, so presses that waited for this process to own the session can be read now.
 */
export async function writeSessionSummary(
  files: SummaryFiles,
  stateFolder: string,
  source: SummarySource,
  s: Session,
  view: SessionView,
  now: number,
  pid: number | null,
  outcomes: Readonly<Record<string, LocalPressOutcome>> = {},
): Promise<boolean> {
  try {
    const path = localSummaryPath(stateFolder, source.client, source.sessionId)
    const kept = readLocalSummary(await files.read(path))
    const owner = pid ?? kept?.pid ?? null
    if (owner === null) return false
    const pressOutcomes = newest({ ...kept?.pressOutcomes, ...outcomes })
    if (await isPressUnsettled(files, stateFolder, source.sessionId, pressOutcomes, now)) return false
    const { role, explicitParentKey } = topologyFromEnv(source.env)
    const summary = sessionSummaryOf({
      sessionKey: sessionKeyOf('local', 'local', source.sessionId),
      sessionId: source.sessionId,
      provider: 'local',
      client: source.client,
      host: 'local',
      name: source.projectFolder?.split('/').filter(Boolean).pop() ?? source.agent,
      project: source.projectFolder,
      agent: source.agent,
      ...(role && { role }),
      explicitParentKey,
      nativeParentKey: null,
      writtenAt: now,
      pid: owner,
      session: s,
      view,
      openDialog: source.openDialog,
      canFocus: false,
      remoteActions: source.remoteActions,
      pressOutcomes,
    })
    const isWritten = await writeLocalSummary(
      { ...files, remove: path => files.removeFiles([path]) },
      stateFolder,
      summary,
    )
    if (!isWritten) return false
    await pruneEnded(files, stateFolder, source.client, path, now)

    return kept?.pid !== owner
  } catch (error) {
    files.log(`inbox: the session summary could not be written: ${error instanceof Error ? error.message : error}`)
    return false
  }
}

/** The summaries of `client` in the summary folder, besides `own`, with the pid each names. */
async function summariesOf(files: SummaryFiles, stateFolder: string, client: ClientId, own: string | null) {
  const folder = localSummariesFolder(stateFolder)
  const paths = (await files.list(folder))
    .filter(name => name.startsWith(`${client}-`) && name.endsWith('.json'))
    .map(name => `${folder}/${name}`)
    .filter(path => path !== own)
  const read = await Promise.all(
    paths.map(async path => {
      const text = await files.read(path)
      return { path, text, kept: readLocalSummary(text) }
    }),
  )

  return read.flatMap(({ path, text, kept }) =>
    kept && text !== null ? [{ path, text, sessionId: kept.sessionId, pid: kept.pid }] : [],
  )
}

/**
 * Removes the summaries of `client` besides `own` whose process has ended, each only while it is unchanged since read.
 * Keeps every one when that cannot be told.
 */
async function pruneEnded(files: SummaryFiles, stateFolder: string, client: ClientId, own: string, now: number) {
  const owned = (await summariesOf(files, stateFolder, client, own)).flatMap(e =>
    e.pid === null ? [] : [{ path: e.path, text: e.text, pid: e.pid }],
  )
  if (owned.length === 0) return
  const live = await files.livePids([...new Set(owned.map(e => e.pid))])
  if (!live) return
  const remove = (path: string) => files.removeFiles([path])
  for (const e of owned.filter(x => !live.has(x.pid)))
    await removeSummaryIfUnchanged({ ...files, remove }, e.path, e.text, now)
}

/**
 * Removes `client`'s summary of session `sessionId` as the session ends, while it names `pid`, and the session's entry in
 * the registry an earlier build wrote. Without `pid` it removes the summary whatever pid it names. A failure is logged.
 */
export async function removeSessionSummary(
  files: SummaryFiles,
  stateFolder: string,
  client: ClientId,
  sessionId: string,
  pid?: number | null,
): Promise<void> {
  try {
    const path = localSummaryPath(stateFolder, client, sessionId)
    const kept = readLocalSummary(await files.read(path))
    const isOwned = pid === undefined || kept?.pid === pid
    if (isOwned) await files.removeFiles([path, `${stateFolder}/registry/${client}-${sessionFile(sessionId)}`])
  } catch (error) {
    files.log(`inbox: the session summary could not be removed: ${error instanceof Error ? error.message : error}`)
  }
}

/** A temporary file younger than this may be one a host is still writing. */
const TEMPORARY_AGE_MS = 60_000
/**
 * A press folder whose files are all older than this, for a session with no live summary, is removed. Exact reads a
 * press file still there after `REMOTE_PRESS_EXPIRY_MS` as expired, so the folder stays a while longer.
 */
const PRESS_FOLDER_AGE_MS = 5 * REMOTE_PRESS_EXPIRY_MS

/**
 * When a temporary summary or registry file was made, from its name: `<file>.json.<ms>.<nonce>.tmp`, or an earlier
 * build's registry name `<file>.json.<ms in base 36>-<count>.tmp`. Null for another name.
 */
function temporaryTime(name: string): number | null {
  const ms = /\.json\.(\d{12,15})\.[0-9a-z]+\.tmp$/.exec(name)?.[1]
  if (ms !== undefined) return Number(ms)
  const base36 = /\.json\.([0-9a-z]{1,12})-\d{1,15}\.tmp$/.exec(name)?.[1]

  return base36 === undefined ? null : parseInt(base36, 36)
}

/** The sessions whose summary names a live process or none. Null when that cannot be told. */
async function liveSessions(files: SummaryFiles, stateFolder: string): Promise<ReadonlySet<string> | null> {
  const folder = localSummariesFolder(stateFolder)
  const names = (await files.list(folder)).filter(name => name.endsWith('.json'))
  const kept = (
    await Promise.all(names.map(async name => readLocalSummary(await files.read(`${folder}/${name}`))))
  ).filter(k => k !== null)
  const pids = [...new Set(kept.flatMap(k => (k.pid === null ? [] : [k.pid])))]
  const live = pids.length > 0 ? await files.livePids(pids) : new Set<number>()

  return live && new Set(kept.filter(k => k.pid === null || live.has(k.pid)).map(k => k.sessionId))
}

/**
 * Removes what hosts and scoped inboxes left behind in the local state folder: temporary summary and registry files
 * over a minute old, temporary and taken press files over `REMOTE_PRESS_EXPIRY_MS` old, and the press folders of
 * sessions with no live summary whose files are all over `PRESS_FOLDER_AGE_MS` old. Each host runs it once as it starts.
 * A failure is logged.
 */
export async function sweepLocalState(files: SummaryFiles, stateFolder: string, now: number): Promise<void> {
  try {
    for (const folder of [localSummariesFolder(stateFolder), `${stateFolder}/registry`]) {
      const old = (await files.list(folder)).filter(name => {
        const at = temporaryTime(name)
        return at !== null && now - at >= TEMPORARY_AGE_MS
      })
      await files.removeFiles(old.map(name => `${folder}/${name}`))
    }
    const live = await liveSessions(files, stateFolder)
    if (!live) return
    const root = `${stateFolder}/presses`
    for (const id of (await files.list(root)).filter(name => isSessionFile(`${name}.json`))) {
      const folder = `${root}/${id}`
      const names = await files.list(folder)
      const age = (name: string) => now - (pressTime(name) ?? 0)
      const isLeftover = (name: string) =>
        (name.endsWith('.tmp') || name.endsWith('.taken')) && age(name) >= REMOTE_PRESS_EXPIRY_MS
      const isDone = !live.has(id) && names.every(name => age(name) >= PRESS_FOLDER_AGE_MS)
      try {
        await files.removeFiles((isDone ? names : names.filter(isLeftover)).map(name => `${folder}/${name}`))
        if (isDone) await files.removeEmptyFolder(folder)
      } catch (error) {
        files.log(`inbox: the press folder ${id} could not be swept: ${error instanceof Error ? error.message : error}`)
      }
    }
  } catch (error) {
    files.log(`inbox: the local state could not be swept: ${error instanceof Error ? error.message : error}`)
  }
}
