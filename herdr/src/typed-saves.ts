import { isReplySaved, mayStillBeTaken } from '../../core/view/ui-controller-sent-reply'
import type { SessionView } from '../../core/view/session-view'
import {
  settledTyped,
  typedChanges,
  typedFate,
  typedWords,
  withTypedChanges,
  withTypedWords,
} from '../../core/view/typed-words'
import type { TypedChanges, TypedWords } from '../../types'
import type { CachedSession } from './cached-session'
import type { HerdrProvider } from './herdr-provider'
import { endsWithin } from './reads'
import type { ScopeContext } from './scope-context'
import type { ScopedList } from './scoped-list'
import type { SessionPage } from './session-page'
import type { RecoveredReply, TypedFile, TypedFiles } from './typed-files'

type RowWords = TypedChanges[string]

/** How long after its pane last ran a look still counts as the sender of a reply, since a pane can go without closing. */
const SENDER_LEASE_MS = 10_000

/** The longest a press waits for the save before it. */
const SAVE_BEFORE_SEND_MS = 150

/** Where the person types a session's replies: its own page, or a list of several sessions' rows. */
type Look = {
  owner: object
  /** The row whose field is open there. */
  typing: string | null
  words: TypedWords | null
  take(changes: TypedChanges): void
}

type Pane = {
  provider: HerdrProvider
  lists(): readonly ScopedList[]
  pages(): Iterable<SessionPage>
  nextPressId(): number
}

const at = (typed: TypedWords | null, row: string): RowWords => ({
  draft: typed?.drafts[row] ?? null,
  sent: typed?.sent[row] ?? null,
})

const sentKey = ({ sent }: RowWords) =>
  sent &&
  JSON.stringify([
    sent.isConfirmed,
    sent.atBefore,
    sent.deliveryId,
    sent.isDraftCleared === true,
    sent.text,
    sent.waitsUntil,
  ])

/** Whether two looks hold the same words for a row. A list keeps no time for a draft, so the time does not count. */
const isSameRow = (a: RowWords, b: RowWords): boolean => a.draft?.text === b.draft?.text && sentKey(a) === sentKey(b)

function changedRows(from: TypedWords | null, to: TypedWords | null): [string, RowWords][] {
  return Object.entries(typedChanges(from, to) ?? {}).filter(([row, now]) => !isSameRow(at(from, row), now))
}

function pageLook(page: SessionPage, view: SessionView, cx: ScopeContext | undefined): Look {
  return {
    owner: page,
    typing: page.ui.typing,
    words: typedWords(page.ui, view.lastActions),
    take(changes) {
      const isTaken = (row: string) => row in changes
      const others = <T>(rows: Record<string, T>): Record<string, T> =>
        Object.fromEntries(Object.entries(rows).filter(([row]) => !isTaken(row)))
      const ui = { ...page.ui, drafts: others(page.ui.drafts), sentReplies: others(page.ui.sentReplies) }
      page.ui = withTypedWords(ui, withTypedChanges(null, changes))
      if (cx && page.isCurrent()) page.viewCache.prepare(cx)
    },
  }
}

function listLook(list: ScopedList, entry: CachedSession, view: SessionView, nextPressId: () => number): Look {
  const { sessionKey, homeKey } = entry
  const prefix = `scoped:${sessionKey}/`
  const { typing, drafts, sentReplies } = list

  return {
    owner: list,
    typing: typing?.startsWith(prefix) ? typing.slice(prefix.length) : null,
    words: typedWords(sentReplies.heldUnder(prefix, drafts), view.lastActions),
    take(changes) {
      for (const [rowId, { draft, sent }] of Object.entries(changes)) {
        const blockId = prefix + rowId
        if (draft) drafts.set(blockId, draft.text)
        else drafts.delete(blockId)
        const text = sent?.text ?? draft?.text.trim()
        const reply = sent && text !== undefined ? { ...sent, text, rowId, uiPressId: nextPressId() } : null
        sentReplies.restore(blockId, sessionKey, homeKey, reply)
      }
    },
  }
}

/**
 * Keeps one pane's pages and lists in step with the app's typed words. What the person types on one goes to the file and
 * to the others, whose field on that row is not open. When two fields on one row were typed in, the last words win.
 */
export class TypedSaves {
  /** What each page or list last had in common with the shared words of a file. */
  private readonly seen = new WeakMap<object, Map<string, TypedWords | null>>()

  constructor(
    private readonly pane: Pane,
    private readonly files: TypedFiles,
  ) {}

  private looksAt(entry: CachedSession, cx?: ScopeContext): Look[] {
    const { pane } = this
    const pages = [...pane.pages()].flatMap(page =>
      page.homeKey === entry.homeKey && page.view !== null ? [pageLook(page, page.view, cx)] : [],
    )
    const { view } = entry
    if (view === null) return pages
    const { sessionKey, homeKey } = entry
    const lists = pane
      .lists()
      .filter(l => l.drawn.homes.get(sessionKey) === homeKey || l.sentReplies.holdsWordsFor(sessionKey, homeKey))
    return [...pages, ...lists.map(list => listLook(list, entry, view, pane.nextPressId))]
  }

  /** Puts what the person changed on `look` in the shared words. */
  private give(look: Look, seen: TypedWords | null, file: TypedFile, now: number): void {
    for (const [row, words] of changedRows(seen, look.words)) {
      const isOver = words.draft === null && words.sent === null
      if (words.sent === null && file.senders.get(row)?.look === look.owner) file.senders.delete(row)
      if (isOver && !isSameRow(at(seen, row), at(file.typed, row))) continue
      const draft = words.draft && { ...words.draft, since: words.draft.since || now }
      file.typed = withTypedChanges(file.typed, { [row]: { ...words, draft } })
      if (words.sent) file.senders.set(row, { look: look.owner, at: now })
      else file.senders.delete(row)
    }
  }

  /**
   * Lets every look show a sent reply's words once the session says they did not arrive. The look that sent it may not
   * hear of that, since a page behind another takes no reads.
   */
  private freeEnded(looks: readonly Look[], entry: CachedSession, view: SessionView, file: TypedFile, now: number) {
    for (const [row, sender] of file.senders) {
      const isHere = looks.some(l => l.owner === sender.look)
      if (isHere) sender.at = now
      const isOut = !isHere || entry.queue.outs.some(o => o.rowId === row)
      const fate = typedFate(file.typed, row, view.lastActions, isOut)
      const isOnItsWay = fate === 'wait' || fate === 'release'
      if (!isOnItsWay || now - sender.at > SENDER_LEASE_MS) file.senders.delete(row)
    }
  }

  /** Brings `look` what another one changed. Gives whether that was anything. */
  private take(look: Look, file: TypedFile): boolean {
    const isElsewhere = (row: string) => file.senders.has(row) && file.senders.get(row)?.look !== look.owner
    const hidden = Object.keys(file.typed?.sent ?? {}).filter(isElsewhere)
    const shown = withTypedChanges(
      file.typed,
      Object.fromEntries(hidden.map(row => [row, { draft: null, sent: null }])),
    )
    const isBusy = (row: string) => row === look.typing || file.senders.get(row)?.look === look.owner
    const changes = changedRows(look.words, shown).filter(([row]) => !isBusy(row))
    if (changes.length === 0) return false
    look.take(Object.fromEntries(changes))
    return true
  }

  private settleRecovered(entry: CachedSession, file: TypedFile, view: SessionView, now: number) {
    const last = entry.readable?.lastPress
    let waiting: Map<string, RecoveredReply> | undefined
    for (const [id, reply] of file.recovered) {
      const refused = last && last.id === reply.requestId && last.outcome !== 'applied'
      const onItsWay = mayStillBeTaken(reply, now) && !isReplySaved(reply, view.lastActions[id])
      if (!refused && onItsWay) continue
      waiting ??= new Map(file.recovered)
      waiting.delete(id)
      const sent = file.typed?.sent[id]
      if (refused && sent?.waitsUntil === reply.waitsUntil) {
        const draft = file.typed?.drafts[id] ?? { text: reply.text, since: now }
        file.typed = withTypedChanges(file.typed, { [id]: { draft, sent: null } })
      }
    }
    if (waiting) file.recovered = waiting
  }

  /** Shares what changed on each page and list since the last call, and draws when one took words in. */
  sync(cx?: ScopeContext, now = Date.now()): void {
    let isTaken = false
    for (const entry of this.pane.provider.every) {
      const file = this.files.at(entry)
      if (!file.isRead) continue
      const looks = this.looksAt(entry, cx)
      for (const look of looks) this.give(look, this.seenBy(look.owner).get(file.path) ?? null, file, now)
      const { view } = entry
      if (view !== null) {
        file.typed = settledTyped(file.typed, view.lastActions)
        const lines = entry.queue.lines
        this.settleRecovered(entry, file, view, now)
        entry.queue.restoreReplies(file.recovered, entry.readable?.lastPress ?? null, now)
        if (lines !== entry.queue.lines) isTaken = true
        this.freeEnded(looks, entry, view, file, now)
      }
      for (const look of looks) isTaken = this.take(look, file) || isTaken
      for (const { owner, words } of this.looksAt(entry)) this.seenBy(owner).set(file.path, words)
    }
    if (isTaken) cx?.notify()
  }

  private seenBy(owner: object): Map<string, TypedWords | null> {
    const seen = this.seen.get(owner) ?? new Map<string, TypedWords | null>()
    this.seen.set(owner, seen)
    return seen
  }

  save(cx: ScopeContext): void {
    this.sync(cx)
    const { every, live } = this.pane.provider
    this.files.save(every, cx)
    this.files.tidy(live, cx)
  }

  /**
   * Saves the words of `entry` before a press of it goes out, so the file of a reply that went out always says it was
   * sent. A save that fails or takes longer than `SAVE_BEFORE_SEND_MS` holds no press back.
   */
  async saveBeforeSend(entry: CachedSession, cx: ScopeContext): Promise<void> {
    const save = async () => {
      this.sync(cx)
      await this.files.saveNow([entry])
    }
    await endsWithin(save(), SAVE_BEFORE_SEND_MS, cx.timer).catch(() => false)
  }

  /** Saves as the pane closes, and leaves its sent replies to the panes that stay. */
  async close(): Promise<void> {
    this.sync()
    const { every } = this.pane.provider
    const owners = new Set<object>([...this.pane.pages(), ...this.pane.lists()])
    for (const { senders } of every.map(entry => this.files.at(entry)))
      for (const [row, { look }] of senders) if (owners.has(look)) senders.delete(row)
    await this.files.saveNow(every)
  }
}
