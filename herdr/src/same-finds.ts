import { buildSessionTree, type SessionKey, type SessionSummary } from '../../core/domain/session-tree'
import {
  mergedSameFindings,
  sameFindingsAfter,
  sameFindingsFrom,
  sameFindingsText,
  type SameFindings,
} from '../../core/view/same-findings'
import type { HerdrProvider } from './herdr-provider'
import { ReadGate, type ReadContext } from './reads'
import type { TypedIo } from './typed-files'

/** The sessions with no saved inbox. A session that ends deletes its file, which can be before its label goes. */
const withoutInboxIn = (provider: HerdrProvider): SessionKey[] =>
  provider.every.filter(entry => entry.held.read?.is === 'missing').map(entry => entry.sessionKey)

/** The sessions that list no rows because their saved inbox is missing, or their host could not read it. */
export const rowlessIn = (provider: HerdrProvider): SessionKey[] => [
  ...provider.every.filter(entry => entry.readable?.isReadFailed).map(entry => entry.sessionKey),
  ...withoutInboxIn(provider),
]

/** The one file of the pairs, on this computer, which only this person can read. */
export type SameIo = Pick<TypedIo, 'read' | 'write' | 'make'> & { path(): string }

/** How long a save may take before the next one starts anyway, since Herdr can stop a task without a word. */
const SAVE_LEASE_MS = 10_000
const MOST_TRIES = 3

/**
 * The findings of two sessions that name the same fault, for every pane of the app, so a list of several sessions
 * shows each fault once. The file keeps them across restarts, when the words of a pair may have changed.
 */
export class SameFinds {
  pairs: SameFindings = []
  private saved: SameFindings = this.pairs
  /** The file's text as last read or written, or null when there is no file. */
  private text: string | null = null
  private isRead = false
  /** The sessions each pane last compared. */
  private readonly compared = new WeakMap<HerdrProvider, readonly SessionSummary[]>()
  private readonly saves = new ReadGate(SAVE_LEASE_MS)

  constructor(private readonly io: SameIo | null) {}

  /** Whether the file is still to be read. */
  get isWaiting(): boolean {
    return this.io !== null && !this.isRead
  }

  /** Reads the file once, before the first rows show. One that can't be read is tried at the next read. */
  async read(): Promise<void> {
    const { io } = this
    if (io === null || this.isRead) return
    const text = await io.read(io.path()).catch(() => undefined)
    if (text === undefined || this.isRead) return
    this.isRead = this.take(text)
  }

  /** Takes in what the file holds. Gives false for a file another version of the look wrote, which stays as it is. */
  private take(text: string | null): boolean {
    const held = sameFindingsFrom(text)
    if (held === null) return false
    this.saved = held
    this.pairs = mergedSameFindings(held, this.pairs)
    this.text = text
    return true
  }

  /** Compares the findings of the sessions `provider` holds. Gives whether what a list shows can have changed. */
  compare(provider: HerdrProvider, now: number): boolean {
    const { summaries, degraded, unread } = provider.list(now)
    const last = this.compared.get(provider)
    const isUnchanged = last?.length === summaries.length && last.every((summary, i) => summary === summaries[i])
    if (isUnchanged) return false
    const pressed = provider.every.filter(entry => entry.queue.shown.length > 0).map(entry => entry.sessionKey)
    const uncertain = [...degraded.flatMap(d => d.affectedSessionKeys), ...rowlessIn(provider), ...pressed]
    const read = { tree: buildSessionTree(summaries), unread, uncertain, withoutInbox: withoutInboxIn(provider) }
    const pairs = sameFindingsAfter(this.pairs, read, now)
    this.compared.set(provider, summaries)
    const isChanged = pairs !== this.pairs
    this.pairs = pairs
    return isChanged
  }

  save<C>(cx: ReadContext<C>): void {
    if (this.isRead && this.pairs !== this.saved) this.saves.run('same', true, cx, () => this.write())
  }

  private async write(): Promise<void> {
    const { io } = this
    if (io === null) return
    for (let tries = 0; tries < MOST_TRIES && this.pairs !== this.saved; tries += 1) {
      if (this.text === null) {
        if (!(await io.make(io.path()).catch(() => false))) return
        this.text = ''
      }
      const { pairs, text: expected } = this
      const text = sameFindingsText(pairs)
      const isWritten = await io.write(io.path(), text, expected).then(
        () => true,
        () => false,
      )
      if (isWritten) {
        this.saved = pairs
        this.text = text
        continue
      }
      const theirs = await io.read(io.path()).catch(() => undefined)
      if (theirs === undefined || theirs === expected || !this.take(theirs)) return
    }
  }
}
