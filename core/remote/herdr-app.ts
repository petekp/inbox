import type { HerdrPressOutcome, Session } from '../../types'
import type { ClientId } from '../domain/client-features'
import { pressFolder, publishedSessionPath } from './herdr'
import { herdrEnvelope } from './herdr-envelope'
import type { EnvelopeSource } from './herdr-envelope'
import { withDrawnPrData } from './herdr-pr-data'
import { fileTime, isLookFile, isPressFile, isPrsShownFile, isStatusShownFile, pressFile } from './herdr-press-file'
import { withCollapse } from '../view/collapse'
import { missingCheck } from '../view/press-preconditions'
import type { HerdrFile } from './herdr-press-file'
import { startPress } from '../runtime/host-press'
import type { PressHost, PressOutcome } from '../runtime/host-press'
import { lookReportedOn } from '../runtime/session-status'
import { rowsInPlace } from '../runtime/session-presses'
import type { ViewerStore } from '../runtime/remote-viewers'
import { applyViewerUpdate } from './herdr-viewer-update'
import { startRemoteCommand } from './remote-commands'
import type { StartedCommand } from './remote-commands'
import { clipLabel } from '../domain/text'
import { PRESS_LIFETIME_MS } from '../domain/preconditions'
import { isMissingFile } from './press-file-checks'
import { joinPath } from '../domain/local-paths'

/**
 * The file calls a host publishes with. `move` replaces `to` in one step, so the Herdr look never reads half a file.
 * `remove` and `removeFolder` resolve when there was nothing to remove.
 */
export type PublishFiles = {
  write: (path: string, text: string) => Promise<void>
  move: (from: string, to: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeFolder: (path: string) => Promise<void>
}

/**
 * The file calls a host reads presses with. `list` gives a folder's file names, and rejects for a missing folder with
 * the code `isMissingFile` reads. `move` rejects when `from` is gone, as when another process took the file first.
 */
export type PressFiles = Pick<PublishFiles, 'move' | 'remove'> & {
  list: (folder: string) => Promise<readonly string[]>
  read: (path: string) => Promise<string>
}

/** Whether the session's published file names `host` and `terminal`. False when it is missing or not JSON. */
export async function isPublishedHere(
  read: (path: string) => Promise<string>,
  appHome: string,
  sessionId: string,
  host: ClientId,
  terminal: string,
): Promise<boolean> {
  try {
    const envelope = JSON.parse(await read(publishedSessionPath(appHome, sessionId))) as {
      host?: unknown
      terminal?: unknown
    } | null

    return envelope?.host === host && envelope.terminal === terminal
  } catch {
    return false
  }
}

/** The most a published file may hold, since Herdr's `readTextFile` reads at most 1 MiB. */
export const PUBLISH_LIMIT_BYTES = 1024 * 1024

function utf8Bytes(text: string): number {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }

  return bytes
}

const isOverLimit = (text: string) => text.length * 3 > PUBLISH_LIMIT_BYTES && utf8Bytes(text) > PUBLISH_LIMIT_BYTES

/**
 * `s` without the closed items and findings that no row draws in place, which the look folds under its closed count.
 * The rows a remote viewer holds stay.
 */
function withoutFoldedClosed(s: Session, now: number, viewers: EnvelopeSource['viewers']): Session {
  const inPlace = rowsInPlace(s, now, viewers)
  const { closed, closedFindings } = s.ledger

  return {
    ...s,
    ledger: {
      ...s.ledger,
      closed: closed.filter(c => inPlace.has(c.id)),
      closedFindings: closedFindings.filter(f => inPlace.has(f.id)),
    },
  }
}

/**
 * The text of the session's envelope, with the PR data `withDrawnPrData` keeps. Over `PUBLISH_LIMIT_BYTES`, it leaves
 * out the folded closed items, as `trimmed`. When that is still over, the text goes out with every open item and `log`
 * says so.
 */
export function publishedText(source: EnvelopeSource, session: Session, log: (text: string) => void): string {
  const drawn = withDrawnPrData(session)
  const text = JSON.stringify(herdrEnvelope(source, drawn))
  if (!isOverLimit(text)) return text
  const trimmed = JSON.stringify(
    herdrEnvelope(source, withoutFoldedClosed(drawn, source.writtenAt, source.viewers), true),
  )
  if (isOverLimit(trimmed))
    log(`Herdr publish is over ${PUBLISH_LIMIT_BYTES} bytes after trimming, so the look cannot read it`)

  return trimmed
}

/**
 * Writes the session's envelope beside its file, then moves it over the file. A temporary name never ends in `.json`.
 * A failed write or move removes the temporary file and rejects.
 */
export async function publishSession(
  files: PublishFiles,
  appHome: string,
  source: EnvelopeSource,
  session: Session,
  log: (text: string) => void,
): Promise<void> {
  const path = publishedSessionPath(appHome, source.sessionId)
  const temporary = `${path}.${source.writtenAt}-${Math.random().toString(36).slice(2)}.tmp`
  try {
    await files.write(temporary, publishedText(source, session, log))
    await files.move(temporary, path)
  } catch (err) {
    await files.remove(temporary).catch(() => undefined)
    throw err
  }
}

/**
 * Publishes the session when there is an app home, and resolves whether its file now holds it. A host labels its
 * terminal with the session only then, so the labels never name a file that was not written. A failure goes to `log`.
 */
export function publishedSession(
  files: PublishFiles,
  appHome: string | null,
  source: EnvelopeSource,
  session: Session,
  log: (text: string) => void,
): Promise<boolean> {
  if (!appHome) return Promise.resolve(false)

  return publishSession(files, appHome, source, session, log).then(
    () => true,
    (err: unknown) => {
      log(`Herdr publish failed: ${err instanceof Error ? err.message : String(err)}`)
      return false
    },
  )
}

/**
 * Removes the session's published file and its press folder, as when the session ends or the host moves to another.
 * No host applies a press for that session after this.
 */
export async function unpublishSession(
  files: Pick<PublishFiles, 'remove' | 'removeFolder'>,
  appHome: string,
  sessionId: string,
): Promise<void> {
  await Promise.all([
    files.remove(publishedSessionPath(appHome, sessionId)),
    files.removeFolder(pressFolder(appHome, sessionId)),
  ])
}

/**
 * A file a host applied. `waiting` runs what waits for the agent's turn to end: a press's message the host holds until
 * then, and the opens and copies after it. Null when the file is done. `retries` counts the times the host ran a
 * session write's change again, as the mod does when another write landed first.
 */
export type StartedFile = { waiting: (() => Promise<unknown>) | null; retries?: number }

const DONE: StartedFile = { waiting: null }

/**
 * Applies one press file for `sessionId`: a press, or a look at the Status. Resolves once it is done, or once it is
 * saved with a message that waits for the agent's turn. Null leaves the file for later, as when the host no longer runs
 * that session. A rejection is logged, and the file is removed as for an applied press.
 */
export type ApplyPress = (sessionId: string, file: HerdrFile) => Promise<StartedFile | null>

/** The most characters of a name or reason from a press file that a log line holds. */
const LOGGED_CHARS = 100

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const logged = (text: string) => clipLabel(text, LOGGED_CHARS)

/**
 * Returns a drain: it applies each press file waiting for a session, oldest first by `fileTime`, and removes the file. It
 * reads a folder only when `owns` says this process runs the session there. Legacy files use a process-specific rename.
 * Version-2 files stay in place until their start returns; their saved command admission prevents repeated effects. A
 * file `pressFile` refuses or that cannot be read is logged and removed. A drain fails when the folder of a session this
 * process runs cannot be listed, so a host never counts that folder as read. One drain of a folder runs at a time, and a
 * drain asked for while one runs runs once more after it, even one that failed, so a press that lands mid-drain is not
 * missed. The drain does not wait for what a file leaves `waiting`, so a message held until the agent's turn ends holds up no file behind it.
 * Each folder's waiting messages run one after another, so they reach the agent in press order. `refused` hears of each
 * file `pressFile` refuses, by the file's name without `.json`. `beforeRemoved` runs after each press is applied and
 * before its file is removed.
 */
export function pressDrainer(
  files: PressFiles,
  owns: (sessionId: string) => Promise<boolean>,
  apply: ApplyPress,
  log: (text: string) => void,
  now = Date.now,
  refused?: (sessionId: string, id: string, reason: string) => void,
  beforeRemoved?: (sessionId: string) => Promise<unknown>,
): (folder: string, sessionId: string, found?: PressFound) => Promise<void> {
  const takenMark = `.${Math.random().toString(36).slice(2)}.taken`
  const draining = new Map<string, { again: boolean; found: PressFound; done: Promise<void> }>()
  const waitingRuns = new Map<string, Promise<void>>()
  const runInOrder = (folder: string, waiting: () => Promise<unknown>, onError: (err: unknown) => void) => {
    const next = (waitingRuns.get(folder) ?? Promise.resolve()).then(waiting).then(() => undefined, onError)
    waitingRuns.set(folder, next)
    void next.then(() => {
      if (waitingRuns.get(folder) === next) waitingRuns.delete(folder)
    })
  }

  const drainOnce = async (folder: string, sessionId: string, found: PressFound) => {
    const isOwned = () => owns(sessionId).catch(() => false)
    let listed: readonly string[]
    try {
      listed = await files.list(folder)
    } catch (err) {
      if (isMissingFile(err) || !(await isOwned())) return
      throw err
    }
    const names = listed.filter(name => name.endsWith('.json')).sort()
    if (names.length === 0 || !(await isOwned())) return
    const waiting: { path: string; taken: string; file: HerdrFile; at: number }[] = []
    for (const name of names) {
      const path = joinPath(folder, name)
      const taken = `${path}${takenMark}`
      const candidate = await files.read(path).then(pressFile, () => null)
      if (candidate?.ok && candidate.file.format === 2) {
        waiting.push({ path, taken: path, file: candidate.file, at: now() })
        continue
      }
      if (
        !(await files.move(path, taken).then(
          () => true,
          () => false,
        ))
      )
        continue
      const read = await files.read(taken).then(pressFile, (err: unknown) => ({
        ok: false as const,
        reason: `not read: ${message(err)}`,
      }))
      if (read.ok) waiting.push({ path, taken, file: read.file, at: now() })
      else {
        log(`Herdr press ${logged(name)} refused: ${logged(read.reason)}`)
        refused?.(sessionId, name.slice(0, -'.json'.length), read.reason)
        await files.remove(taken).catch(() => undefined)
      }
    }
    const failed = (file: HerdrFile) => (err: unknown) => log(`Herdr press ${logged(file.id)} failed: ${message(err)}`)
    for (const { path, taken, file, at } of waiting.sort((a, b) => fileTime(a.file) - fileTime(b.file))) {
      const begun = now()
      const started = await apply(sessionId, file).catch((err: unknown) => {
        failed(file)(err)
        if (file.format !== 2) return DONE
        return file.kind === 'viewer' || now() - file.issuedAt >= PRESS_LIFETIME_MS ? DONE : null
      })
      if (started) {
        if (isPressFile(file) || (file.format === 2 && file.kind === 'command'))
          log(
            `Herdr press ${logged(file.id)} taken ${at - fileTime(file)} ms after it was pressed, found by ${found}; its apply began ${begun - at} ms later and took ${now() - begun} ms, with ${started.retries ?? 0} write retries`,
          )
        if (started.waiting) runInOrder(folder, started.waiting, failed(file))
        if (beforeRemoved) await beforeRemoved(sessionId).catch(failed(file))
        await files
          .remove(taken)
          .catch((err: unknown) => log(`Herdr press ${logged(file.id)} not removed: ${message(err)}`))
      } else if (taken !== path) {
        await files
          .move(taken, path)
          .catch((err: unknown) => log(`Herdr press ${logged(file.id)} not put back: ${message(err)}`))
      }
    }
  }

  return async (folder, sessionId, found = 'start') => {
    const running = draining.get(folder)
    if (running) {
      if (!running.again || found === 'wake') running.found = found
      running.again = true
      return running.done
    }
    const entry = { again: false, found, done: Promise.resolve() }
    draining.set(folder, entry)
    entry.done = (async () => {
      try {
        let failure: { err: unknown } | null
        do {
          entry.again = false
          failure = await drainOnce(folder, sessionId, entry.found).then(
            () => null,
            (err: unknown) => ({ err }),
          )
        } while (entry.again)
        if (failure) throw failure.err
      } finally {
        draining.delete(folder)
      }
    })()

    return entry.done
  }
}

/** How often a host reads its press folders when no wake came, in case it missed one. */
export const PRESS_POLL_MS = 10_000

/** What made a host read its press folder: following starting, a wake, or the `PRESS_POLL_MS` read. */
export type PressFound = 'start' | 'wake' | 'poll'

/**
 * Applies presses until stopped: `drain` runs at once, at each wake that `wakes` gives, and every `PRESS_POLL_MS`.
 * `wakes` starts what wakes it, such as a file watcher, and returns how to stop that. A failed drain goes to `log`,
 * whether it rejects or throws before it returns, and the next read runs as planned. `read` runs after each drain that
 * finished, so a host can say when it last read its presses.
 */
export function followPresses(
  drain: (found: PressFound) => Promise<void>,
  wakes: (wake: () => void) => () => void,
  every: (ms: number, fn: () => void) => () => void,
  log: (text: string) => void,
  read: () => void = () => undefined,
): () => void {
  const failed = (err: unknown) => log(`Herdr presses not read: ${message(err)}`)
  const wake = (found: PressFound) => {
    try {
      void drain(found).then(read, failed)
    } catch (err) {
      failed(err)
    }
  }
  wake('start')
  const stopPoll = every(PRESS_POLL_MS, () => wake('poll'))
  const stopWakes = wakes(() => wake('wake'))

  return () => {
    stopPoll()
    stopWakes()
  }
}

/** What a look or collapse file comes to as a press outcome: nothing to show, copy or wait for. */
const LOOK_OUTCOME: PressOutcome = {
  copy: null,
  error: null,
  note: null,
  isUnconfirmed: false,
  isRowFailed: false,
  wakesAfterSettle: false,
}

/**
 * A file the Herdr look wrote, applied: done with its outcome, or saved with a message the host holds until the agent's
 * turn ends, which `finish` sends before the press's opens and copies.
 */
type StartedHerdrFile = StartedCommand & { retries?: number }

const finished = (outcome: PressOutcome): StartedHerdrFile => ({ is: 'done', outcome })

/** A host's `StartedFile` for a started Herdr file, which runs `after` with the press's outcome once it is known. */
export const startedFile = (started: StartedHerdrFile, after: (outcome: PressOutcome) => void): StartedFile => {
  const { retries } = started
  if (started.is === 'waiting') return { waiting: async () => after(await started.finish()), retries }
  after(started.outcome)
  return { waiting: null, retries }
}

/** A host that applies Herdr files: a press host, with the store that keeps its viewer leases. */
export type HerdrFileHost<S extends Session> = PressHost<S> & { viewers: ViewerStore }

/** Applies a file the Herdr look wrote, as `applyHerdrFile` does, with its `retries`. */
export async function startHerdrFile<S extends Session>(
  host: HerdrFileHost<S>,
  file: HerdrFile,
  sessionId = '',
): Promise<StartedHerdrFile> {
  let retries = 0
  const update: typeof host.update = change => {
    let runs = 0
    return host.update(saved => {
      if (runs++ > 0) retries += 1
      return change(saved)
    })
  }
  const started = await applyHerdrFile({ ...host, update }, file, sessionId)

  return { ...started, retries }
}

/**
 * Applies a file the Herdr look wrote. A look at the Status counts as `lookReportedOn` counts it, a collapse is
 * saved as `withCollapse` saves it, a report that the look shows the PRs tab makes the host read the session's PRs
 * if they are due, and one that it shows the Status makes the host ask Herdr about the session's delegates if due. A press is applied, then named as the session's `lastHerdrPress`, so the next publish tells the look
 * the outcome even when the press changed nothing, and why when the host applied nothing. A press runs only within
 * `PRESS_LIFETIME_MS` of when the look made it and while its `when` holds, unless the look already ran it. When the look ran the press's opens and copies, `perform` answers
 * with their result instead of running them again. A message the host holds until the agent's turn ends is saved as
 * queued, which is its row's outcome until then: that press is named once saved, and waits to run.
 */
async function applyHerdrFile<S extends Session>(
  host: HerdrFileHost<S>,
  file: HerdrFile,
  sessionId: string,
): Promise<StartedHerdrFile> {
  if (file.format === 2) {
    if (file.kind === 'command') return startRemoteCommand(host, file, sessionId)
    if (file.session !== sessionId) return finished(LOOK_OUTCOME)
    await applyViewerUpdate(host, file)
    return finished(LOOK_OUTCOME)
  }
  if (isLookFile(file)) {
    await host.update(s => lookReportedOn(s, file.look))
    return finished(LOOK_OUTCOME)
  }
  if (isPrsShownFile(file)) {
    await host.refreshPrsIfDue?.()
    return finished(LOOK_OUTCOME)
  }
  if (isStatusShownFile(file)) {
    await host.checkDelegatesIfDue?.()
    return finished(LOOK_OUTCOME)
  }
  if (!isPressFile(file)) {
    const { row, isCollapsed, at } = file.collapse
    await host.update(s => withCollapse(s, row, isCollapsed, at))
    return finished(LOOK_OUTCOME)
  }
  const missing = missingCheck(file.press, file.when ?? [])
  if (missing !== null) {
    await host.update(s => ({ ...s, lastHerdrPress: { id: file.id, outcome: 'refused', why: missing } }))
    return finished({ ...LOOK_OUTCOME, error: missing })
  }
  const { result } = file
  const expires = { kind: 'expires-at' as const, at: file.pressedAt + PRESS_LIFETIME_MS }
  const started = await startPress(
    result ? { ...host, perform: async () => result.error } : host,
    file.press,
    false,
    file.holds,
    undefined,
    result ? [] : [...(file.when ?? []), expires],
    file.pressedAt,
    result,
  )
  const lastOf = (outcome: PressOutcome | null): HerdrPressOutcome => {
    if (outcome?.note === 'stale') return { id: file.id, outcome: 'stale' }
    const why = started.effects === null ? (outcome?.error ?? started.unread) : null

    return why ? { id: file.id, outcome: 'refused', why } : { id: file.id, outcome: 'applied' }
  }
  const saveLast = (outcome: PressOutcome | null) => host.update(s => ({ ...s, lastHerdrPress: lastOf(outcome) }))
  const isQueuedOnSave =
    host.isDeliveryHeldUntilRun === true && (started.effects?.some(e => e.kind === 'send') ?? false)
  if (!isQueuedOnSave) {
    const outcome = await started.finish()
    await saveLast(outcome)
    return finished(outcome)
  }
  const lastUnsaved = await saveLast(null).then(
    () => null,
    (err: unknown) => err,
  )

  return {
    is: 'waiting',
    finish: async () => {
      const outcome = await started.finish()
      if (lastUnsaved !== null) throw lastUnsaved
      return outcome
    },
  }
}
