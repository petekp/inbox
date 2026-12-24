import type { SessionView } from '../../core/view/session-view'
import { noticeOf, notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { collapsedOf } from '../../core/view/ui-controller-selection'
import { withUnshownReplies } from '../../core/view/unshown-press'
import type { UiState } from '../../core/view/ui-controller-types'
import { lookUiOf } from './controller'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { PageFollowed } from './follow'
import type { Unreachable, HeldRead } from './reads'
import type { PressQueue } from './press-queue'
import type { PageWork } from './paint-steps'
import { drawableReadView, screenOf, showsMetGoal, undrawableReadView } from './screen'
import { paneFit } from './paint-theme'
import { withReadShown } from './shown-press'

type Read = Extract<ReadSession, { is: 'read' }>

/** What `screenAt` reads of the look: what runs on its page's terminal, and the page's presses and machine. */
type Look = {
  followed: PageFollowed
  page: {
    queue: Pick<PressQueue, 'outs' | 'lines' | 'copies' | 'shown'>
    unreachable: Unreachable | null
    machine: string | null
  }
}

/** A read that landed with a move, with the look and the controller state of that moment. */
type Noted = { look: Look; read: Read | null; ui: UiState; now: number }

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
  }
  const lookUi = lookUiOf(ui, view && { ...view, collapsed: collapsed(view) })

  return screenOf(look.followed, read, lookUi, presses)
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

/** Copies what can change before the step draws the read. */
export function notedRead({ followed, page }: Look, read: Read | null, ui: UiState, now: number): Noted {
  const { unreachable, machine, queue } = page
  const { outs, lines, copies, shown } = queue

  return { look: { followed, page: { queue: { outs, lines, copies, shown }, unreachable, machine } }, read, ui, now }
}

/** The blocks the look draws for `read` as it was at `noted`, each as text, by id. */
function* blockTexts({ look, ui, now }: Noted, read: Read): PageWork<ReadonlyMap<string, string>> {
  const readShown = withReadShown(read, look.page.queue.shown)
  const undrawable = undrawableReadView(readShown, now, holdsOf(ui, now), notesOf(ui), look.page.machine)
  yield
  const view = drawableReadView(readShown, undrawable)
  yield
  const screen = screenAt(look, read, ui, view, now)
  const blocks = screen.is === 'inbox' ? screen.blocks : []

  return new Map(blocks.map(b => [b.id, JSON.stringify(b)]))
}

/** The ids of the blocks the noted read changes from `from`, both drawn with the controller state of that moment. */
export function* fetchedIds(from: Read | null, noted: Noted): PageWork<ReadonlySet<string>> {
  const { read } = noted
  if (from === null || read === null || from === read) return NONE_FETCHED
  const before = yield* blockTexts(noted, from)
  yield
  const after = yield* blockTexts(noted, read)

  return new Set([...after].flatMap(([id, text]) => (before.get(id) === text ? [] : [id])))
}

/**
 * The blocks a read changed between two draws. A read and the person's move can land between two draws, and what the
 * read changed is not theirs, so it moves as a publish does. The move only notes the read. The step that draws it
 * compares the two, since building a session's view twice takes longer than Herdr gives a key press.
 */
export class FetchedReads {
  private drawn: { read: Read | null; at: number; before: Read | null } = { read: null, at: 0, before: null }
  private noted: Noted | null = null

  /** Notes the read `read`, which lands with a move the next draw shows. */
  note(look: Look, read: Read | null, ui: UiState, now: number): void {
    this.noted = notedRead(look, read, ui, now)
  }

  /**
   * The blocks a read changed for the draw at `now` that shows `read`. An answer draw shows the reply as input. Draws
   * in the same millisecond are one frame, so a draw in the millisecond of the draw before it also counts what a read
   * changed for that one.
   */
  *drew(read: Read | null, isAnswer: boolean, now: number): PageWork<ReadonlySet<string>> {
    const { drawn, noted } = this
    const before = drawn.at === now ? drawn.before : drawn.read
    this.drawn = { read, at: now, before }
    this.noted = null

    return isAnswer || noted === null ? NONE_FETCHED : yield* fetchedIds(before, noted)
  }
}
