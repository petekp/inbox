import { PRESS_LIFETIME_MS } from '../../core/domain/preconditions'
import { sessionFile } from '../../core/view/session-files'
import { isSameTyped, typedChanges, typedRowsOf, withTypedChanges } from '../../core/view/typed-words'
import type { TypedWords } from '../../types'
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

/** One session's typed words: as its file holds them, and as the panes have them now. */
export type TypedFile = {
  readonly path: string
  /** The file's text and words as last read or written. The text is null when there is no file. */
  text: string | null
  saved: TypedWords | null
  typed: TypedWords | null
  /** When Herdr last listed the session as running, as the file says. */
  seenAt: number
  isRead: boolean
  isRunning: boolean
  /** The look that has a sent reply on its way, by row, and when its pane last ran. No other look shows its words. */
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
function parsed(text: string | null): { typed: TypedWords | null; seenAt: number | null } | null {
  const nothing = { typed: null, seenAt: null }
  try {
    const file = JSON.parse(text || 'null') as { format?: unknown; rows?: unknown; seenAt?: unknown } | null
    if (file === null) return nothing
    if (file.format !== TYPED_FORMAT) return null
    const rows = typedRowsOf(file.rows)
    return { typed: rows && withTypedChanges(null, rows), seenAt: typeof file.seenAt === 'number' ? file.seenAt : null }
  } catch {
    return nothing
  }
}

/**
 * `typed` as an earlier run of the app left it at `seenAt`. A host can take a press file it wrote until the press's
 * lifetime ends, so each unconfirmed reply waits that long before its words count as not sent.
 */
function leftBefore(typed: TypedWords | null, seenAt: number): TypedWords | null {
  if (typed === null) return null
  const waiting = Object.entries(typed.sent).map(([row, sent]) => {
    const waitsUntil = sent.waitsUntil ?? seenAt + PRESS_LIFETIME_MS
    return [row, sent.isConfirmed ? sent : { ...sent, waitsUntil }] as const
  })
  return { ...typed, sent: Object.fromEntries(waiting) }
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
    const typed = leftBefore(held.typed, seenAt)
    Object.assign(file, { text, saved: typed, typed, seenAt, isRead: true })
  }

  private isDue(file: TypedFile, now: number): boolean {
    const isSeenDue = file.isRunning && file.typed !== null && now - file.seenAt >= DAY_MS
    return file.isRead && (isSeenDue || file.text === '' || !isSameTyped(file.saved, file.typed))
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
      const { path, typed } = file
      if (file.text === null) {
        if (!(await io.make(path).catch(() => false))) return
        file.text = ''
      }
      const seenAt = Date.now()
      const rows = typedChanges(null, typed)
      // Only a restart needs this deadline. While the pane is open the press queue owns delivery and cancellation.
      for (const out of queue?.outs ?? []) {
        const row = rows?.[out.rowId]
        if (!row?.sent || row.sent.isConfirmed || out.reply === undefined) continue
        const text = row.sent.text ?? row.draft?.text.trim()
        if (text === out.reply) row.sent = { ...row.sent, waitsUntil: out.expiresAt }
      }
      if (queue && rows) {
        for (const [id, row] of Object.entries(rows)) {
          if (row.draft && !row.sent) row.sent = queue.pendingReply(id, row.draft.text)
        }
      }
      const text = rows === null ? '' : JSON.stringify({ format: TYPED_FORMAT, seenAt, rows })
      const expected = file.text
      const isWritten = await io.write(path, text, expected).then(
        () => true,
        () => false,
      )
      if (isWritten) Object.assign(file, { text, saved: typed, seenAt })
      else if (!(await this.takeOther(file, expected, { text, typed, seenAt }))) return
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
    own: Pick<TypedFile, 'text' | 'typed' | 'seenAt'>,
  ): Promise<boolean> {
    const text = await this.io.read(file.path).catch(() => undefined)
    if (text === undefined) return false
    if (text === file.text) return text !== expected
    if (text === own.text) {
      Object.assign(file, { text, saved: own.typed, seenAt: own.seenAt })
      return true
    }
    const theirs = parsed(text)
    if (theirs === null) return false
    const changes = typedChanges(file.saved, file.typed)
    const typed = changes === null ? theirs.typed : withTypedChanges(theirs.typed, changes)
    Object.assign(file, { text, saved: theirs.typed, seenAt: theirs.seenAt ?? 0, typed })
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
        if (file) Object.assign(file, { text: null, saved: null, typed: null })
      }
    })
  }
}
