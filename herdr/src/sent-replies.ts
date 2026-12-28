import type { SessionKey } from '../../core/domain/session-tree'
import { isPressConfirmed, noteText } from '../../core/view/press-reducer'
import type { SessionView } from '../../core/view/session-view'
import { replyFate, SPEAKS_FOR_ROW } from '../../core/view/ui-controller-reply'
import {
  editsSentReply,
  isReplyUnsent,
  mayStillBeTaken,
  opensWithoutSentText,
  replyDeliveryId,
} from '../../core/view/ui-controller-sent-reply'
import type { UiState } from '../../types'
import type { HomeKey } from './session-homes'
import type { HerdrProvider } from './herdr-provider'
import type { Ended } from './out'
import type { PressQueue } from './press-queue'

/**
 * A typed reply sent from All or a coordinator's page: its row's block, the session and row it went to, the id its press ends
 * under, its words, the `at` of the row's last action when it was sent, its field's hint, the counts of the person's
 * moves and list uses when it was sent, whether the look is still sending it, why it was refused when the look found
 * that itself, and whether a field opened since took its words out of the draft.
 */
type SentReply = {
  blockId: string
  sessionKey: SessionKey
  rowId: string
  uiPressId: number
  text: string
  atBefore: number | null
  hint: string | null
  moves: number
  listUses: number
  isSending: boolean
  refusal: string | null
  isConfirmed: boolean
  deliveryId?: string
  isDraftCleared?: boolean
  waitsUntil?: number
}

/** What the look holds when it settles its sent replies: drafts, press errors, the open field, moves and next press id. */
type LookNow = {
  drafts: Map<string, string>
  pressErrors: Map<string, string>
  typing: string | null
  moves: number
  nextPressId: number
}

/** A session as the provider holds it: its press queue, and its view once read. */
type SessionOf = (key: SessionKey) => { queue: PressQueue; view: SessionView | null } | undefined

/** The rows whose reply came back, with their hints, and whether a draft or press error changed. */
type Settled = { back: { blockId: string; hint: string | null }[]; isChanged: boolean }

/**
 * The typed replies sent from All or a coordinator's page. Each keeps its draft until its session's view shows how it went, by
 * the rule the single-session looks use, `replyFate`: the draft goes once the reply arrived unedited with its field
 * closed, and stays when the reply was refused, taken back or never confirmed. A field opened while the host holds the
 * reply starts empty, and the words of a reply that did not arrive come back once it closes, unless the person typed others.
 */
export class SentReplies {
  private readonly sent = new Map<number, SentReply>()
  /** The words of replies that have not arrived, by row, until its field is closed or the reply arrives. */
  private readonly returning = new Map<string, string>()
  private listUses = 0
  private readonly draftOwners = new Map<string, { sessionKey: SessionKey; homeKey: HomeKey }>()

  rememberHome(blockId: string, sessionKey: SessionKey, homeKey: HomeKey) {
    this.draftOwners.set(blockId, { sessionKey, homeKey })
  }

  hasPending(blockId?: string): boolean {
    if (blockId === undefined) return this.sent.size > 0 || this.returning.size > 0
    if (this.returning.has(blockId)) return true
    for (const reply of this.sent.values()) if (reply.blockId === blockId) return true
    return false
  }

  /** Whether a press of `action` on row `blockId` would speak over a reply the look is still sending on it. */
  isOverReply(blockId: string, action: string): boolean {
    return SPEAKS_FOR_ROW.has(action) && [...this.sent.values()].some(r => r.isSending && r.blockId === blockId)
  }

  /** Whether the list holds words, or a sent reply, for a row of session `key` under `homeKey`. */
  holdsWordsFor(key: SessionKey, homeKey: HomeKey): boolean {
    return [...this.draftOwners.values()].some(o => o.sessionKey === key && o.homeKey === homeKey)
  }

  /** The words and the newest sent reply of each row whose block id starts with `prefix`, by row, as a session's page has them. */
  heldUnder(prefix: string, drafts: ReadonlyMap<string, string>): Pick<UiState, 'drafts' | 'sentReplies'> {
    const held: Pick<UiState, 'drafts' | 'sentReplies'> = { drafts: {}, sentReplies: {} }
    for (const [blockId, text] of [...this.returning, ...drafts])
      if (blockId.startsWith(prefix)) held.drafts[blockId.slice(prefix.length)] = { text, since: 0 }
    for (const [pressId, reply] of this.sent) {
      const { blockId, rowId, text, atBefore, isConfirmed, deliveryId, isDraftCleared, waitsUntil } = reply
      if (blockId.startsWith(prefix))
        held.sentReplies[rowId] = {
          pressId,
          text,
          atBefore,
          isConfirmed,
          ...(deliveryId === undefined ? {} : { deliveryId }),
          ...(isDraftCleared === undefined ? {} : { isDraftCleared }),
          ...(waitsUntil === undefined ? {} : { waitsUntil }),
        }
    }

    return held
  }

  /** Has row `blockId` wait for `reply`, which another page or an earlier run of the app sent, or for none. */
  restore(
    blockId: string,
    sessionKey: SessionKey,
    homeKey: HomeKey,
    reply: Pick<
      SentReply,
      'rowId' | 'uiPressId' | 'text' | 'atBefore' | 'isConfirmed' | 'deliveryId' | 'isDraftCleared' | 'waitsUntil'
    > | null,
  ): void {
    this.forget(blockId)
    this.rememberHome(blockId, sessionKey, homeKey)
    if (reply === null) return
    const over = { hint: null, moves: -1, listUses: -1, isSending: false, refusal: null }
    this.sent.set(reply.uiPressId, { ...reply, ...over, blockId, sessionKey })
  }

  /** Drops each draft whose session id is now listed under another app home, which is another session. */
  dropStrayDrafts(
    list: Pick<LookNow, 'drafts' | 'typing'> & { typingHint: string | null },
    provider: HerdrProvider,
  ): void {
    for (const [blockId, { sessionKey, homeKey }] of this.draftOwners) {
      if (!list.drafts.has(blockId) && !this.hasPending(blockId)) {
        this.draftOwners.delete(blockId)
        continue
      }
      const listed = provider.entryOf(sessionKey)
      if (listed === undefined || listed.homeKey === homeKey) continue
      list.drafts.delete(blockId)
      this.forget(blockId)
      if (list.typing === blockId) list.typing = list.typingHint = null
      this.draftOwners.delete(blockId)
    }
  }

  editDraft(blockId: string, previous: string, text: string, provider: HerdrProvider) {
    for (const [id, reply] of this.sent) {
      if (reply.blockId !== blockId || !editsSentReply(reply, previous, text)) continue
      provider.entryOf(reply.sessionKey)?.queue.forget('scoped', id)
      this.sent.delete(id)
      this.returning.delete(blockId)
    }
  }

  private forget(blockId: string) {
    this.returning.delete(blockId)
    for (const [id, reply] of this.sent) if (reply.blockId === blockId) this.sent.delete(id)
  }

  /** Takes row `blockId`'s draft out of `drafts` when it is a sent reply that its host still holds. */
  clearWaiting(blockId: string, drafts: Map<string, string>, sessionOf: SessionOf): void {
    const draft = drafts.get(blockId)?.trim()
    for (const [pressId, r] of this.sent) {
      if (r.blockId !== blockId || r.text !== draft) continue
      const session = sessionOf(r.sessionKey)
      const out = session?.queue.outOf('scoped', pressId)?.isStarted === true
      if (!opensWithoutSentText({ ...r, pressId }, session?.view, r.rowId, out)) continue
      r.isDraftCleared = true
      drafts.delete(blockId)
    }
  }

  /** Notes a wheel or a pointer move over the list, which counts as a move, as it does in the single-session look. */
  useList(): void {
    this.listUses += 1
  }

  /** Starts waiting on `reply`, as it was sent to a session whose view was `view`. */
  add(
    reply: Omit<SentReply, 'atBefore' | 'listUses' | 'isSending' | 'refusal' | 'isConfirmed' | 'isDraftCleared'>,
    view: SessionView | null | undefined,
  ): void {
    const atBefore = view?.lastActions[reply.rowId]?.at ?? null
    this.sent.set(reply.uiPressId, {
      ...reply,
      atBefore,
      listUses: this.listUses,
      isSending: true,
      refusal: null,
      isConfirmed: false,
    })
  }

  /** Forgets the reply under `uiPressId`, whose press Herdr refused to start. */
  drop(uiPressId: number): void {
    this.sent.delete(uiPressId)
  }

  /** Notes that the look finished sending the reply under `uiPressId`, refused for `refusal` when it found that itself. */
  sendEnded(uiPressId: number, refusal: string | null): void {
    const reply = this.sent.get(uiPressId)
    if (!reply) return
    reply.isSending = false
    reply.refusal = refusal
  }

  /** Stops waiting for the task that sends the reply under `uiPressId`, which Herdr can have stopped. */
  stopWaiting(uiPressId: number): void {
    if (this.sent.get(uiPressId)?.isSending) this.sendEnded(uiPressId, null)
  }

  /**
   * Ends each sent reply the look finished sending whose press left its session's queue, once the session's view
   * settles it. The newest reply on a row sets its press error to how the press ended, and only it lets the draft go.
   * Gives the rows whose reply came back refused or stale while the person made no move or press since, so the look
   * opens their field again.
   */
  settle(now: LookNow, sessionOf: SessionOf): Settled {
    const settled: Settled = { back: [], isChanged: false }
    if (!this.hasPending()) return settled
    const latest = new Map<string, number>()
    for (const reply of this.sent.values())
      latest.set(reply.blockId, Math.max(latest.get(reply.blockId) ?? 0, reply.uiPressId))
    for (const [uiPressId, reply] of this.sent) {
      if (reply.isSending) continue
      const session = sessionOf(reply.sessionKey)
      const isNewest = latest.get(reply.blockId) === uiPressId
      const ended: Ended['outcome'] | undefined =
        reply.refusal !== null
          ? { error: reply.refusal, note: null, isUnconfirmed: false }
          : session?.queue.takeEndedFor('scoped', uiPressId)?.outcome
      if (ended !== undefined && isNewest) {
        settled.isChanged = true
        const message = ended.error ?? (ended.note === 'stale' ? noteText() : null)
        if (message === null) now.pressErrors.delete(reply.blockId)
        else now.pressErrors.set(reply.blockId, message)
      }
      if (ended !== undefined) {
        if (ended.error !== null || ended.note !== null) {
          this.sent.delete(uiPressId)
          if (isNewest && reply.isDraftCleared) this.returning.set(reply.blockId, reply.text)
          const isBack = ended.error !== null || ended.note === 'stale'
          const isQuiet = now.moves === reply.moves && this.listUses === reply.listUses
          const hasNotMoved = now.typing === null && isQuiet && now.nextPressId === uiPressId + 1
          if (isBack && hasNotMoved) settled.back.push({ blockId: reply.blockId, hint: reply.hint })
          continue
        }
        reply.isConfirmed = isPressConfirmed(ended)
      }
      if (!session?.view || session.queue.outOf('scoped', uiPressId) !== undefined) continue
      const last = session.view.lastActions[reply.rowId]
      reply.deliveryId = replyDeliveryId({ ...reply, pressId: uiPressId }, last)
      const sent = { ...reply, pressId: uiPressId }
      const fate = replyFate(sent, last, mayStillBeTaken(sent, Date.now()))
      if (fate === 'wait' || (fate === 'release' && now.typing === reply.blockId)) continue
      const isKept = fate === 'keep' || fate === 'unconfirmed'
      const isComingBack = isKept && isNewest && reply.isDraftCleared && isReplyUnsent(sent, last)
      if (isComingBack) this.returning.set(reply.blockId, reply.text)
      if (fate === 'unconfirmed') continue
      this.sent.delete(uiPressId)
      if (fate === 'release' && this.returning.get(reply.blockId) === reply.text) this.returning.delete(reply.blockId)
      if (
        fate !== 'release' ||
        reply.isDraftCleared ||
        !isNewest ||
        now.drafts.get(reply.blockId)?.trim() !== reply.text
      )
        continue
      now.drafts.delete(reply.blockId)
      settled.isChanged = true
    }
    for (const [blockId, text] of this.returning) {
      if (now.typing === blockId) continue
      this.returning.delete(blockId)
      if (now.drafts.get(blockId)?.trim()) continue
      now.drafts.set(blockId, text)
      const id = latest.get(blockId)
      const reply = id !== undefined ? this.sent.get(id) : undefined
      if (reply?.text === text) reply.isDraftCleared = false
      settled.isChanged = true
    }

    return settled
  }
}
