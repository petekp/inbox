import type { FocusHandle } from 'gpui-kit'
import type { Block, Button } from './blocks'
import type { DrawMemory } from './draw-memory'
import type { TabCell } from './draw'
import type { Followed } from './follow'
import type { LookReports } from './look-reports'
import type { DrawnOn } from './page-rows'
import type { PaneContext } from './paint-context'
import type { DrawnFields } from './paint-field'
import type { ListScroll } from './paint-list'
import type { TypedKey } from './paint-screen'
import type { PaneSteps } from './paint-steps'
import type { PanePages } from './pane-pages'
import type { PaneSight } from './pane-sight'
import type { PaneWidth } from './pane-width'
import type { ReducedMotion } from './reduced-motion'
import type { RefusalNotice } from './refusal-notice'
import type { ScopeController } from './scope-controller'

/** What the pane gives each step that works out its page. */
export type InboxRenderHost = DrawnFields & {
  /** The pages for this draw to show. */
  nextPages(): PanePages
  /** What runs on the terminal the look follows. */
  atTerminal: Followed
  paneWidth: number
  width: PaneWidth
  readonly drawn: DrawMemory
  focus: FocusHandle | null
  movedAt: number
  notice: RefusalNotice
  steps: PaneSteps
  sight: PaneSight
  look: LookReports
  scopes: Pick<ScopeController, 'putAway' | 'results'>
  reducedMotion: ReducedMotion
  scroll: ListScroll | null
  /** Whether the open text field went while the person typed in it. */
  isFieldLost: boolean
  turned(cx: PaneContext): void
  movePage(place: string, move: (pages: PanePages) => void, cx: PaneContext): void
  takeKeys(cx: PaneContext): void
  focusTerminal(terminal?: string): void
  /** Presses `button` on the page and list it was drawn on. */
  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: PaneContext): void
  onKey(drawn: DrawnKeys, key: TypedKey, cx: PaneContext): void
}

/** What a key acts on: the page one draw showed, with its tabs and blocks. */
export type DrawnKeys = DrawnOn & {
  tabs: TabCell[]
  blocks: Block[]
  isHelpShown: boolean
  /** The row whose text field was open, or null. */
  typing: string | null
  /** Names the page on top at the draw. */
  place: string
}
