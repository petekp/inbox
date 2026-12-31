import { groupScopedAsks } from '../../core/view/scoped-groups'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { PageBanner } from './draw-scoped-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { Block } from './blocks'
import type { CoordinatorRows } from './draw-coordinator'
import type { ProjectRows } from './draw-project-list'
import { askGroupBlocks } from './draw-ask-groups'
import type { PageRows } from './draw-scoped-rows'
import type { NewRowsButton, StillPage } from './still-all'
import type { PressedRows } from '../../core/view/still-page'
import type { HereEffect } from './run-here'
import type { PressKind } from '../../types'
import type { ResumeAllPress } from '../../core/view/scoped-resume'
import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import type { PutAwayPress } from './put-away'

export type ScopedActionTarget = {
  id: string
  sessionKey: SessionKey
  press?: RowPress | PrPress
  kind?: PressKind
  label: string
  preconditions: Precondition[]
  focusTerminal?: string
  /** The opens a Local press runs on this computer, with `press` naming the press. */
  opens?: HereEffect[]
  /** For Not now on a question an empty tab lists and its Undo, which send nothing. */
  putAway?: PutAwayPress
  /** For an Undo or Cancel, when its row closed. */
  closedAt?: number
  /** The words of the held reply this Cancel takes back, with the hint of the field they go back in. */
  heldReply?: { text: string; hint: string }
}

export type ScopedReplyTarget = {
  /** Whether its row closed elsewhere, so the words typed on it go nowhere. */
  isClosed?: boolean
  blockId: string
  sessionKey: SessionKey
  rowId: string
  preconditions: Precondition[]
  label: string
}

export type ScopedDrawResult = {
  banners: PageBanner[]
  blocks: Block[]
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  selectedKey: string | null
  /** All's order, for its next draw to keep. */
  order?: ShownOrder
  /** On a coordinator's page, what the sessions it runs add to the tab shown. `blocks` has the same blocks in one list. */
  under?: CoordinatorRows
  /** On a session's page, the list of the person's projects, which `blocks` ends with. */
  projects?: ProjectRows
  /** The press Resume all sends if pressed now, and whether its last press's result drew. */
  resumeAll?: { offered: ResumeAllPress | null; isResultShown: boolean }
  /** What All holds still from, and the person's presses after this draw. */
  still?: StillPage
  pressedRows?: PressedRows
  newRows?: NewRowsButton | null
  /** Whether All waits for the first read of its sessions, and shows only that. */
  isReading?: boolean
}

/**
 * The stopped turns and open dialogs that lead a coordinator's Asks, under their headings, with Resume all for those an
 * API error stopped. `apiErrorStops` is what it continues, which has the coordinator's own too.
 */
export function drawStopGroups(
  stops: readonly ScopedAskRow[],
  scope: Scope,
  rows: PageRows,
  resume: { resumeAll?: ResumeAllDraw; apiErrorStops: readonly ScopedAskRow[] },
): Pick<ScopedDrawResult, 'blocks' | 'resumeAll'> {
  const isResultDue = isResumeResultDue(resume.resumeAll, rows.clock)

  return askGroupBlocks(groupScopedAsks(stops, scope, isResultDue), rows, resume)
}
