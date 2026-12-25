import type { SessionKey } from '../../core/domain/session-tree'
import { isPressConfirmed, noteText } from '../../core/view/press-reducer'
import type { SessionView } from '../../core/view/session-view'
import { replyFate } from '../../core/view/ui-controller-reply'
import type { Ended } from './out'
import type { PressQueue } from './press-queue'

/**
 * A typed reply sent from All or a coordinator's page: its row's block, the session and row it went to, the id its press ends
 * under, its words, the `at` of the row's last action when it was sent, its field's hint, the counts of the person's
 * moves and list uses when it was sent, whether the look is still sending it, and why it was refused when the look found
 * that itself.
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
 * closed, and stays when the reply was refused, taken back or never confirmed.
 */
export class SentReplies {
  private readonly sent = new Map<number, SentReply>()
  private listUses = 0

  /** Notes a wheel or a pointer move over the list, which counts as a move, as it does in the single-session look. */
  useList(): void {
    this.listUses += 1
  }

  /** Starts waiting on `reply`, as it was sent to a session whose view was `view`. */
  add(
    reply: Omit<SentReply, 'atBefore' | 'listUses' | 'isSending' | 'refusal' | 'isConfirmed'>,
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
    for (const [uiPressId, reply] of this.sent) {
      if (reply.isSending) continue
      const session = sessionOf(reply.sessionKey)
      const isNewest = ![...this.sent.values()].some(r => r.blockId === reply.blockId && r.uiPressId > uiPressId)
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
          const isBack = ended.error !== null || ended.note === 'stale'
          const isQuiet = now.moves === reply.moves && this.listUses === reply.listUses
          const hasNotMoved = now.typing === null && isQuiet && now.nextPressId === uiPressId + 1
          if (isBack && hasNotMoved) settled.back.push({ blockId: reply.blockId, hint: reply.hint })
          continue
        }
        reply.isConfirmed = isPressConfirmed(ended)
      }
      if (!session?.view || session.queue.outOf('scoped', uiPressId) !== undefined) continue
      const fate = replyFate({ ...reply, pressId: uiPressId }, session.view.lastActions[reply.rowId], false)
      if (fate === 'wait' || (fate === 'release' && now.typing === reply.blockId)) continue
      this.sent.delete(uiPressId)
      if (fate !== 'release' || !isNewest || now.drafts.get(reply.blockId)?.trim() !== reply.text) continue
      now.drafts.delete(reply.blockId)
      settled.isChanged = true
    }
    return settled
  }
}
