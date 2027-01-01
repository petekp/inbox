import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import type { CollapseSaves } from './collapse'
import type { LookContext, PressPane } from './look-presses'
import type { PressQueue } from './press-queue'
import type { RefusalNotice } from './refusal-notice'
import type { SessionPage } from './session-page'
import type { StatusLook } from './status-look'

/** What a page uses of the pane, which draws one page at a time. */
export interface PagePane extends PressPane {
  collapses: CollapseSaves
  /** `typed` brings a page the words and answers its session has unsent. */
  readonly scopes: PressPane['scopes'] & { typed: { sync(cx: LookContext): void } | null }
  /** The queue of a page with no session, which sends nothing. */
  readonly idleQueue: PressQueue
  /** Whether `page` is on top in the last finished draw, or in the draw to come. */
  isCurrent(page: SessionPage): boolean
  /** Runs before a move of the person's changes `page`. */
  moving(page: SessionPage, now: number): void
  /** Runs once `page` took a read, before its controller hears of it. */
  tookRead(page: SessionPage, now: number): void
  /** Runs once the person's events changed `page`, before their commands. `isPress` says they only pressed a button. */
  applied(page: SessionPage, isPress: boolean, now: number): void
  /** What the pane tells the sessions' hosts about the person's looks. */
  readonly look: { status: Pick<StatusLook, 'choicesListed'> }
  readonly notice: Pick<RefusalNotice, 'waitsForPointer'>
  /** Scrolls `tab` of `page` to its top. */
  startOver(page: SessionPage, tab: ShownTab): void
  /** Reads the session of a page the pane has just come to. */
  entered(page: SessionPage, cx: LookContext): void
  /** Reads session `key`. With `isCheck`, an unchanged file changes nothing. */
  read(key: SessionKey, cx: LookContext, isCheck: boolean): void
}
