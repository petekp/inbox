import { holdsPart, withPart } from '../../core/view/draft-parts'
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
import type { Draft, SavedReply, TypedChanges, TypedWords } from '../../types'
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
  /** What of a row's words it can hold. A list opens no points page, so it holds the words of a reply alone. Its rows count the answers from `pointDrafts`. */
  kept(words: RowWords): RowWords
  words: TypedWords | null
  take(changes: TypedChanges): void
}

type Pane = {
  provider: HerdrProvider
  lists(): readonly ScopedList[]
  pages(): Iterable<SessionPage>
  nextPressId(): number
}

/** The two parts of a row's words: a typed reply, and the answers to a question's points. A send carries one of them. */
type Part = 'reply' | 'answers'

const otherPart = (part: Part): Part => (part === 'reply' ? 'answers' : 'reply')

const partOf = (sent: SavedReply): Part => (sent.points ? 'answers' : 'reply')

/** Part `reply` of one row's words with part `answers` of another's. A send of `first` goes before the other's. */
function joined(reply: RowWords, answers: RowWords, first: Part): RowWords {
  const { points: _points, tookBack: _tookBack, ...words } = reply.draft ?? { text: '', since: 0 }
  const { points, tookBack } = answers.draft ?? {}
  const isOfPoints = points !== undefined || tookBack !== undefined
  const since = words.since || (answers.draft?.since ?? 0)
  const isEmpty = words.text.trim() === '' && !isOfPoints
  const sentReply = reply.sent && partOf(reply.sent) === 'reply' ? reply.sent : null
  const sentAnswers = answers.sent && partOf(answers.sent) === 'answers' ? answers.sent : null

  return {
    draft: isEmpty ? null : { ...words, since, ...(isOfPoints ? { points, tookBack } : {}) },
    sent: first === 'reply' ? (sentReply ?? sentAnswers) : (sentAnswers ?? sentReply),
  }
}

const NO_WORDS: RowWords = { draft: null, sent: null }

/** `words` with only `part` of them. */
const only = (words: RowWords, part: Part): RowWords =>
  part === 'reply' ? joined(words, NO_WORDS, part) : joined(NO_WORDS, words, part)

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
    sent.points,
    sent.waitsUntil,
  ])

const draftKey = ({ draft }: RowWords) => draft && JSON.stringify([draft.text, draft.points, draft.tookBack])

/** Whether two looks hold the same words for a row. A list keeps no time for a draft, so the time does not count. */
const isSameRow = (a: RowWords, b: RowWords): boolean => draftKey(a) === draftKey(b) && sentKey(a) === sentKey(b)

/**
 * What the shared words of a row become once a look that had `seen` has `words`, while they are `held`. A part the look
 * did not change stays as held. So does one that went from the look after another look changed it.
 */
function withChanges(seen: RowWords, words: RowWords, held: RowWords): RowWords {
  const isChanged = (part: Part) => {
    const [before, now, shared] = [only(seen, part), only(words, part), only(held, part)]
    const isGone = isSameRow(now, NO_WORDS)

    return !isSameRow(before, now) && !(isGone && !isSameRow(before, shared))
  }
  const from = (part: Part) => (isChanged(part) ? words : held)

  return joined(from('reply'), from('answers'), isChanged('answers') ? 'answers' : 'reply')
}

/** `words` without a reply that `held` still has in its draft, once a send of answers takes that reply's place. */
function withoutReplaced(words: RowWords, held: RowWords): RowWords {
  const isReplaced = held.sent !== null && partOf(held.sent) === 'reply' && words.sent?.points !== undefined
  const isInDraft = held.sent?.text === undefined && words.draft?.text === held.draft?.text

  return isReplaced && isInDraft ? { ...words, draft: only(words, 'answers').draft } : words
}

function changedRows(from: TypedWords | null, to: TypedWords | null): [string, RowWords][] {
  return Object.entries(typedChanges(from, to) ?? {}).filter(([row, now]) => !isSameRow(at(from, row), now))
}

/** What of `typed` `look` can hold. */
const keptBy = (look: Look, typed: TypedWords | null): TypedWords | null =>
  withTypedChanges(
    null,
    Object.fromEntries(Object.entries(typedChanges(null, typed) ?? {}).map(([row, words]) => [row, look.kept(words)])),
  )

/** The answers to points in `typed`, without the reply typed beside them. */
function pointDraftsOf(typed: TypedWords | null): Record<string, Draft> {
  return Object.fromEntries(
    Object.keys(typed?.drafts ?? {}).flatMap(row => {
      const { draft } = only(at(typed, row), 'answers')
      return draft ? [[row, draft]] : []
    }),
  )
}

/** Gives `entry` the answers to points in `typed`, and whether they changed. */
export function takePointDrafts(entry: CachedSession, typed: TypedWords | null): boolean {
  const pointDrafts = pointDraftsOf(typed)
  if (JSON.stringify(pointDrafts) === JSON.stringify(entry.pointDrafts)) return false
  entry.pointDrafts = pointDrafts

  return true
}

function pageLook(page: SessionPage, view: SessionView, cx: ScopeContext | undefined): Look {
  return {
    owner: page,
    typing: page.ui.typing ?? (page.ui.pointsPage?.field ? page.ui.pointsPage.id : null),
    kept: words => words,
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
    kept: words => only(words, 'reply'),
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
      if (words.sent === null && file.senders.get(row)?.look === look.owner) file.senders.delete(row)
      const draft = words.draft && { ...words.draft, since: words.draft.since || now }
      const held = at(file.typed, row)
      const given = withoutReplaced(withChanges(at(seen, row), { ...words, draft }, held), held)
      file.typed = withTypedChanges(file.typed, { [row]: given })
      const isItsSend = words.sent !== null && given.sent !== null && partOf(words.sent) === partOf(given.sent)
      if (isItsSend) file.senders.set(row, { look: look.owner, at: now })
      else if (given.sent === null) file.senders.delete(row)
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

  /** Brings `look` what another one changed, but not what another one is sending. Gives whether that was anything. */
  private take(look: Look, file: TypedFile): boolean {
    const isElsewhere = (row: string) => file.senders.has(row) && file.senders.get(row)?.look !== look.owner
    const inSight = withTypedChanges(
      file.typed,
      Object.fromEntries(
        Object.entries(file.typed?.sent ?? {})
          .filter(([row]) => isElsewhere(row))
          .map(([row, sent]) => [row, only(at(file.typed, row), otherPart(partOf(sent)))]),
      ),
    )
    const shown = keptBy(look, inSight)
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
        const typed = file.typed?.drafts[id]
        const draft = !reply.points && holdsPart(typed, reply) ? typed : withPart(typed, reply, now)
        file.typed = withTypedChanges(file.typed, { [id]: { draft: draft ?? null, sent: null } })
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
        entry.queue.restoreReplies(view, file.recovered, entry.readable?.lastPress ?? null, now)
        if (lines !== entry.queue.lines) isTaken = true
        this.freeEnded(looks, entry, view, file, now)
      }
      for (const look of looks) isTaken = this.take(look, file) || isTaken
      for (const { owner, words } of this.looksAt(entry)) this.seenBy(owner).set(file.path, words)
      isTaken = takePointDrafts(entry, file.typed) || isTaken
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
