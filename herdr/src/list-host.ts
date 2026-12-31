import type { SessionKey } from '../../core/domain/session-tree'
import type { HerdrProvider } from './herdr-provider'
import type { PutAwayRows } from './put-away'
import type { ScopeContext } from './scope-context'
import type { SpaceIcons } from './space-icons'
import type { HomeKey } from './session-homes'

/** What the lists of several sessions share: the sessions, one count of press ids, and what the look does as a list changes. */
export type ListHost = {
  readonly provider: HerdrProvider
  readonly presses: { nextId: number }
  readonly putAway: PutAwayRows
  readonly icons: SpaceIcons
  /** Reads every session once a press went out, and settles every list's sent replies. */
  readAfterPress(cx: ScopeContext): Promise<void>
  /** Saves what the person typed for session `key`, before a press of it goes out. */
  saveTyped(key: SessionKey, cx: ScopeContext): Promise<void>
  onField(isMove: boolean): void
  onMoved(isPress: boolean): void
  /** Tells the look why a press on row `blockId` was not applied. */
  onRefused(blockId: string, reason: string): void
}

export const providerHomeMismatch = (provider: HerdrProvider, key: SessionKey, home: HomeKey | undefined) =>
  provider.entryOf(key)?.homeKey !== home

export type PressTerms = Omit<Parameters<HerdrProvider['apply']>[2], 'uiPressId' | 'now' | 'onSent' | 'onTaken'>
