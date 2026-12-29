import { PRESS_LIFETIME_MS } from '../../core/domain/preconditions'
import { sessionFile } from '../../core/view/session-files'
import { holdsPart, isSamePart } from '../../core/view/draft-parts'
import type { SentPart } from '../../core/view/draft-parts'
import { isSameTyped, sentPartOf, typedChanges, typedRowsOf, withTypedChanges } from '../../core/view/typed-words'
import type { TypedChanges, TypedWords } from '../../types'
import type { CachedSession } from './cached-session'
import { hostOf } from './machine'
import { ReadGate, type ReadContext } from './reads'

/** The calls the files of typed words go through, all on this computer. Only `io.ts` makes them. */
export type TypedIo = {
  /** The path of file `name` in the folder of typed words. */
  pathOf(name: string): string
  read(path: string): Promise<string | null>
  /** Rejects when the file no longer holds `expected`. */
  write(path: string, text: string, expected: string): Promise<unknown>
  /** Makes the file, empty, for this person alone, unless it is there. Gives whether it is there now. */
  make(path: string): Promise<boolean>
  /** Deletes the file, unless it has text by now. */
  removeEmpty(path: string): Promise<unknown>
  names(): Promise<string[]>
  /** When the file last changed, or null when that can't be read. */
  changedAt(path: string): Promise<number | null>
}

const TYPED_FORMAT = 1
const DAY_MS = 24 * 60 * 60_000
/** How long the words typed for a session stay once Herdr lists it no more, or lists it as ended. */
export const TYPED_KEEP_MS = 30 * DAY_MS
const FIRST_TIDY_MS = 60_000
const TIDY_MS = 60 * 60_000
/** How long a save may take before the next one starts anyway, since Herdr can stop a task without a word. */
const SAVE_LEASE_MS = 10_000
const MOST_TRIES = 3

/** A reply, or answers to a question's points, that an earlier run of the app sent and no host had taken. */
export type RecoveredReply = SentPart & {
  requestId?: string
  atBefore: number | null
  waitsUntil: number
}

const NO_REQUESTS: ReadonlyMap<string, RecoveredReply> = new Map()

type SavedRows = Record<string, TypedChanges[string] & { requestId?: string }>

/** One session's typed words: as its file holds them, and as the panes have them now. */
export type TypedFile = {
  readonly path: string
  /** The file's text and words as last read or written. The text is null when there is no file. */
  text: string | null
  saved: TypedWords | null
  typed: TypedWords | null
  recovered: ReadonlyMap<string, RecoveredReply>
  savedRequests: ReadonlyMap<string, RecoveredReply>
  /** When Herdr last listed the session as running, as the file says. */
  seenAt: number
  isRead: boolean
  isRunning: boolean
  /** The look that has a sent reply on its way, by row, and when its pane last ran. No other look shows what it sent. */
  readonly senders: Map<string, { look: object; at: number }>
}

type SessionPlace = Pick<CachedSession, 'machine' | 'sessionId' | 'place' | 'ended'> &
  Partial<Pick<CachedSession, 'queue'>>

/** Two machines, or two app homes on one, can hold the same session id, so a file for another machine names both. */
export function typedFileName({ machine, sessionId, place }: Omit<SessionPlace, 'ended'>): string {
  const file = sessionFile(sessionId)
  if (machine === null) return file
  return [hostOf(machine), place.appHome(), file].map(encodeURIComponent).join('@')
}

/** What a file's text holds, or null for one another version of the look wrote, which stays as it is. */
function parsed(text: string | null) {
  const recovered = new Map<string, RecoveredReply>()
  const nothing = { typed: null, seenAt: null, recovered }
  try {
    const file = JSON.parse(text || 'null') as { format?: unknown; rows?: unknown; seenAt?: unknown } | null
    if (file === null) return nothing
    if (file.format !== TYPED_FORMAT) return null
    const rows = typedRowsOf(file.rows)
    if (!rows) return nothing
    const seenAt = typeof file.seenAt === 'number' ? file.seenAt : 0
    for (const [id, row] of Object.entries(rows)) {
      const { sent, draft } = row
      if (!sent || sent.isConfirmed) continue
      const part = sentPartOf({ drafts: draft ? { [id]: draft } : {}, sent: { [id]: sent } }, id)
      if (!part?.text && !part?.points) continue
      const requestId = 'requestId' in row && typeof row.requestId === 'string' ? row.requestId : undefined
      const waitsUntil = sent.waitsUntil ?? seenAt + PRESS_LIFETIME_MS
      recovered.set(id, { requestId, ...part, waitsUntil, atBefore: sent.atBefore })
      const isTypedOver = !part.points && sent.text !== undefined && holdsPart(draft ?? undefined, part)
      row.sent = isTypedOver ? null : { ...sent, waitsUntil }
    }
    return { typed: withTypedChanges(null, rows), seenAt, recovered }
  } catch {
    return nothing
  }
}

function savedRows(typed: TypedWords | null, file: TypedFile, queue: SessionPlace['queue']): SavedRows | null {
  const rows: SavedRows | null = typedChanges(null, typed)
  if (!rows) return null
  for (const [id, prior] of file.recovered) {
    const row = rows[id]
    if (!row || (row.sent && row.sent.waitsUntil !== prior.waitsUntil)) continue
    const { requestId, ...sent } = prior
    row.requestId = requestId
    row.sent ??= { ...sent, isDraftCleared: true, isConfirmed: false }
  }
  // Only a restart needs this deadline. While the pane is open the press queue owns delivery and cancellation.
  for (const out of queue?.outs ?? []) {
    const row = rows[out.rowId]
    if (!row?.sent || row.sent.isConfirmed || out.reply === undefined) continue
    const part = typed && sentPartOf(typed, out.rowId)
    if (!part || !isSamePart(part, out.reply)) continue
    row.requestId = out.pressId
    row.sent = { ...row.sent, waitsUntil: out.expiresAt }
  }
  return rows
}

/**
 * The words the person typed in the look and has not sent, in one private file for each session, on the computer they
 * typed them on. Every pane of the app shares them. A second app that writes the same file is merged with, row by row.
 */
export class TypedFiles {
  private readonly files = new Map<string, TypedFile>()
  private readonly saves = new ReadGate(SAVE_LEASE_MS)
  private tidyAt = Date.now() + FIRST_TIDY_MS

  constructor(readonly io: TypedIo) {}

  at(session: SessionPlace): TypedFile {
    const path = this.io.pathOf(typedFileName(session))
    const file: TypedFile = this.files.get(path) ?? {
      path,
      text: null,
      saved: null,
      typed: null,
      recovered: NO_REQUESTS,
      savedRequests: NO_REQUESTS,
      seenAt: 0,
      isRead: false,
      isRunning: true,
      senders: new Map(),
    }
    file.isRunning = !session.ended
    this.files.set(path, file)
    return file
  }

  /** Reads the session's words once, before its rows first show. A file that can't be read is tried at the next read. */
  async read(session: SessionPlace): Promise<void> {
    const file = this.at(session)
    if (file.isRead) return
    const text = await this.io.read(file.path).catch(() => undefined)
    if (text === undefined || file.isRead) return
    const held = parsed(text)
    if (held === null) return
    const seenAt = held.seenAt ?? 0
    const { typed, recovered } = held
    Object.assign(file, { text, saved: typed, typed, recovered, savedRequests: recovered, seenAt, isRead: true })
  }

  private isDue(file: TypedFile, now: number): boolean {
    const isSeenDue = file.isRunning && file.typed !== null && now - file.seenAt >= DAY_MS
    const requestChanged = file.savedRequests !== file.recovered && file.typed !== null
    return file.isRead && (isSeenDue || requestChanged || file.text === '' || !isSameTyped(file.saved, file.typed))
  }

  /** Saves the words of each of `sessions` that changed, each in a task of its own. */
  save<C>(sessions: readonly SessionPlace[], cx: ReadContext<C>): void {
    for (const session of sessions) {
      const file = this.at(session)
      if (this.isDue(file, Date.now())) this.saves.run(file.path, true, cx, () => this.write(file, session.queue))
    }
  }

  /** Saves in the caller's own time, as when the pane closes. */
  async saveNow(sessions: readonly SessionPlace[]): Promise<void> {
    await Promise.all(sessions.map(session => this.write(this.at(session), session.queue)))
  }

  private async write(file: TypedFile, queue: SessionPlace['queue']): Promise<void> {
    const { io } = this
    for (let tries = 0; tries < MOST_TRIES && this.isDue(file, Date.now()); tries += 1) {
      const { path } = file
      if (file.text === null) {
        if (!(await io.make(path).catch(() => false))) return
        file.text = ''
      }
      const { typed, recovered } = file
      const seenAt = Date.now()
      const rows = savedRows(typed, file, queue)
      const text = rows === null ? '' : JSON.stringify({ format: TYPED_FORMAT, seenAt, rows })
      const expected = file.text
      const isWritten = await io.write(path, text, expected).then(
        () => true,
        () => false,
      )
      if (isWritten) Object.assign(file, { text, saved: typed, seenAt, savedRequests: recovered })
      else if (!(await this.takeOther(file, expected, { text, typed, seenAt, recovered }))) return
      if (file.text !== '' || file.typed !== null) continue
      await io.removeEmpty(path)
      file.text = null
    }
  }

  /**
   * Takes in what another app wrote to the file since it held `expected`, or this write when it landed after all. Gives
   * whether the file holds something else now, as it also does after another save of this app.
   */
  private async takeOther(
    file: TypedFile,
    expected: string,
    own: Pick<TypedFile, 'text' | 'typed' | 'seenAt' | 'recovered'>,
  ): Promise<boolean> {
    const text = await this.io.read(file.path).catch(() => undefined)
    if (text === undefined) return false
    if (text === file.text) return text !== expected
    if (text === own.text) {
      Object.assign(file, { text, saved: own.typed, seenAt: own.seenAt, savedRequests: own.recovered })
      return true
    }
    const theirs = parsed(text)
    if (theirs === null) return false
    const changes = typedChanges(file.saved, file.typed)
    const typed = changes === null ? theirs.typed : withTypedChanges(theirs.typed, changes)
    const recovered = new Map(theirs.recovered)
    for (const [id, prior] of file.savedRequests) {
      const other = recovered.get(id)
      if (
        !file.recovered.has(id) &&
        other &&
        other.requestId === prior.requestId &&
        other.waitsUntil === prior.waitsUntil
      )
        recovered.delete(id)
    }
    for (const id of Object.keys(changes ?? {})) {
      const local = file.recovered.get(id)
      if (local) recovered.set(id, local)
      else recovered.delete(id)
    }
    const hasLocalChange = changes !== null || recovered.size !== theirs.recovered.size
    Object.assign(file, {
      text,
      saved: theirs.typed,
      seenAt: theirs.seenAt ?? 0,
      typed,
      savedRequests: theirs.recovered,
      recovered: hasLocalChange ? recovered : theirs.recovered,
    })
    return true
  }

  /**
   * Once an hour, deletes the file of each session that is not among the `running` ones and was last seen running
   * `TYPED_KEEP_MS` ago.
   */
  tidy<C>(running: readonly SessionPlace[], cx: ReadContext<C>, now = Date.now()): void {
    if (now < this.tidyAt) return
    this.tidyAt = now + TIDY_MS
    const kept = new Set(running.map(s => this.at(s).path))
    this.saves.run('tidy', true, cx, async () => {
      for (const name of await this.io.names()) {
        const path = this.io.pathOf(name)
        if (kept.has(path)) continue
        const text = await this.io.read(path)
        if (text === null) continue
        const seenAt = parsed(text)?.seenAt ?? (await this.io.changedAt(path))
        if (seenAt === null || now - seenAt < TYPED_KEEP_MS) continue
        await this.io.write(path, '', text)
        await this.io.removeEmpty(path)
        const file = this.files.get(path)
        if (file)
          Object.assign(file, {
            text: null,
            saved: null,
            typed: null,
            recovered: NO_REQUESTS,
            savedRequests: NO_REQUESTS,
          })
      }
    })
  }
}
