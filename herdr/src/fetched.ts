import type { SessionView } from '../../core/view/session-view'
import { noticeOf, notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { collapsedOf } from '../../core/view/ui-controller-selection'
import { withUnshownReplies } from '../../core/view/unshown-press'
import type { UiState } from '../../core/view/ui-controller-types'
import { lookUiOf } from './controller'
import type { CoordinatorRows } from './draw-coordinator'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { PageFollowed } from './follow'
import type { Unreachable, HeldRead } from './reads'
import type { PressQueue } from './press-queue'
import { readView, screenOf, showsMetGoal } from './screen'
import { paneFit } from './paint-theme'
import { withReadShown } from './shown-press'

type Read = Extract<ReadSession, { is: 'read' }>

/**
 * What `screenAt` reads of the look: what runs on its page's terminal, the page's presses and machine, and the rows of
 * the sessions its session runs.
 */
type Look = {
  followed: PageFollowed
  under?: CoordinatorRows | null
  page: { queue: PressQueue; unreachable: Unreachable | null; machine: string | null }
}

/** What the look draws for `read` and the controller state `ui`, with `view` the session's view of them. */
function screenAt(look: Look, read: HeldRead | null, ui: UiState, sessionView: SessionView | null, now: number) {
  const view = sessionView && withUnshownReplies(sessionView, ui.pressesOut)
  const collapsed = (v: SessionView) => collapsedOf(ui, v)
  const presses = {
    now,
    view,
    shownSince: ui.shownSince,
    collapsed,
    queue: look.page.queue,
    pressNote: noticeOf(ui, now),
    unreachable: look.page.unreachable,
    under: look.under,
  }
  const lookUi = lookUiOf(ui, view && { ...view, collapsed: collapsed(view) })
  const isCursorElsewhere = look.under != null && look.under.selectedKey !== null
  const shownUi = isCursorElsewhere ? { ...lookUi, selected: null } : lookUi

  return screenOf(look.followed, read, shownUi, presses)
}

/** How the pane fits at `zoom`, and the screen it draws for `view`. */
export function fittedScreen(
  look: Look & {
    page: { read: HeldRead | null }
    paneWidth: number
    listHeight: number | null
  },
  ui: UiState,
  view: SessionView | null,
  now: number,
  zoom: number,
) {
  const fit = paneFit(look, zoom, showsMetGoal(view && { is: 'inbox', view }, ui))

  return { fit, screen: screenAt(look, look.page.read, ui, view, now) }
}

const NONE_FETCHED: ReadonlySet<string> = new Set()

/**
 * The ids of the blocks that the read `to` changes from the read the look last drew, `from`, both drawn with the
 * controller state `ui`.
 */
export function fetchedIds(
  look: Look,
  from: Read | null,
  to: Read | null,
  ui: UiState,
  now: number,
): ReadonlySet<string> {
  if (from === null || to === null || from === to) return NONE_FETCHED
  const blocksOf = (read: Read) => {
    const s = screenAt(
      look,
      read,
      ui,
      readView(withReadShown(read, look.page.queue.shown), now, holdsOf(ui, now), notesOf(ui), look.page.machine),
      now,
    )
    return s.is === 'inbox' ? s.blocks : []
  }
  const before = new Map(blocksOf(from).map(b => [b.id, JSON.stringify(b)]))

  return new Set(blocksOf(to).flatMap(b => (before.get(b.id) === JSON.stringify(b) ? [] : [b.id])))
}

/**
 * The blocks a read changed between two draws. A read and the person's move can land between two draws, and what the
 * read changed is not theirs, so it moves as a publish does.
 */
export class FetchedReads {
  private drawn: { read: Read | null; at: number; before: Read | null } = { read: null, at: 0, before: null }
  private noted = { ids: NONE_FETCHED, inFrame: NONE_FETCHED }

  /** Notes the read `read`, which lands with a move the next draw shows. */
  note(look: Look, read: Read | null, ui: UiState, now: number): void {
    const { at, before } = this.drawn
    const ids = fetchedIds(look, this.drawn.read, read, ui, now)
    this.noted = { ids, inFrame: at === now ? fetchedIds(look, before, read, ui, now) : ids }
  }

  /**
   * The blocks a read changed for the draw at `now` that shows `read`. An answer draw shows the reply as input. Draws
   * in the same millisecond are one frame, so a draw in the millisecond of the draw before it also counts what a read
   * changed for that one.
   */
  drew(read: Read | null, isAnswer: boolean, now: number): ReadonlySet<string> {
    const isSameFrame = this.drawn.at === now
    const ids = isAnswer ? NONE_FETCHED : isSameFrame ? this.noted.inFrame : this.noted.ids
    const before = isSameFrame ? this.drawn.before : this.drawn.read
    this.drawn = { read, at: now, before }
    this.noted = { ids: NONE_FETCHED, inFrame: NONE_FETCHED }
    return ids
  }
}
