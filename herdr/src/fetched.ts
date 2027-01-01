import { withDialogRow } from '../../core/view/dialog-row'
import type { SessionView } from '../../core/view/session-view'
import { noticeOf, notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { collapsedOf } from '../../core/view/ui-controller-selection'
import { withUnshownReplies } from '../../core/view/unshown-press'
import type { UiState } from '../../core/view/ui-controller-types'
import { lookUiOf } from './controller'
import type { NamedElsewhere } from './draw'
import type { CoordinatorRows } from './draw-coordinator'
import type { ProjectRows } from './draw-project-list'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { PageFollowed } from './follow'
import type { Unreachable, HeldRead } from './reads'
import type { PressQueue } from './press-queue'
import type { PageWork } from './paint-page'
import type { ResultPictures } from './result-pictures'
import { screenOf, undrawableReadView } from './screen'
import { paneFit } from './paint-theme'
import { withReadShown } from './shown-press'
import type { ViewCache } from './view-cache'

type Read = Extract<ReadSession, { is: 'read' }>

/**
 * What `screenAt` reads of the look: what runs on its page's terminal, the page's presses and machine, and the rows of
 * other sessions on the page, with whether the cursor is on one.
 */
type Look = {
  followed: PageFollowed
  under?: CoordinatorRows | null
  projects?: ProjectRows | null
  isCursorElsewhere?: boolean
  named?: NamedElsewhere
  /** The copies of the pictures of what goals made, or none where nothing is drawn. */
  results?: Pick<ResultPictures, 'drawnIn'>
  page: {
    queue: Pick<PressQueue, 'outs' | 'lines' | 'copies' | 'shown'>
    unreachable: Unreachable | null
    machine: string | null
    viewCache?: Pick<ViewCache, 'stepsKeeper'>
  }
}

type BlockTexts = ReadonlyMap<string, string>

/** The parts of comparing two reads that have ended, so a call Herdr stops or a page dropped half made repeats only one. */
type Compared = { views: Map<Read, SessionView>; texts: Map<Read, BlockTexts> }

/**
 * A read that landed with a move, with the look and the controller state of that moment. `since` is when the first of
 * the two came since the last page.
 */
type Noted = { look: Look; read: Read | null; ui: UiState; now: number; since: number; compared: Compared }

/** How long a page waits to learn what a read changed. After that the read's changes move with the person's move. */
const LONGEST_WAIT_MS = 1_000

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
    projects: look.projects,
    named: look.named,
    keepSteps: (sessionView && look.page.viewCache?.stepsKeeper(sessionView, now)) ?? null,
  }
  const lookUi = lookUiOf(ui, view && { ...view, collapsed: collapsed(view) })
  const shownUi = look.isCursorElsewhere ? { ...lookUi, selected: null } : lookUi

  const screen = screenOf(look.followed, read, shownUi, presses)
  if (screen.is !== 'inbox' || look.results === undefined) return screen

  return { ...screen, blocks: look.results.drawnIn(screen.blocks, look.page.machine) }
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
  const fit = paneFit(look, zoom)

  return { fit, screen: screenAt(look, look.page.read, ui, view, now) }
}

const NONE_FETCHED: ReadonlySet<string> = new Set()

/** Copies what can change before the step draws the read. */
export function notedRead({ followed, page }: Look, read: Read | null, ui: UiState, now: number, since = now): Noted {
  const { unreachable, machine, queue } = page
  const { outs, lines, copies, shown } = queue
  const look = { followed, page: { queue: { outs, lines, copies, shown }, unreachable, machine } }

  return { look, read, ui, now, since, compared: { views: new Map(), texts: new Map() } }
}

/** The session's view for `read` as it was at `noted`, with terminal controls still in its text, as nothing draws it. */
function comparedView(read: Read, { look, ui, now }: Noted): SessionView {
  const { queue, machine } = look.page
  const { undrawable } = undrawableReadView(
    withReadShown(read, queue.shown),
    now,
    holdsOf(ui, now),
    notesOf(ui),
    machine,
  )

  return withDialogRow(undrawable, read.openDialog, read.envelope.agent)
}

/** The blocks the look draws for `read` as it was at `noted`, each as text, by id. */
function blockTexts(read: Read, view: SessionView, { look, ui, now }: Noted): BlockTexts {
  const screen = screenAt(look, read, ui, view, now)
  const blocks = screen.is === 'inbox' ? screen.blocks : []

  return new Map(blocks.map(b => [b.id, JSON.stringify(b)]))
}

const isLate = ({ since }: Noted, now: number): boolean => now - since > LONGEST_WAIT_MS

/** Runs the next part of comparing the noted read with `from`. Gives whether there was one. */
function comparePart(from: Read | null, noted: Noted): boolean {
  if (from === null || noted.read === null || from === noted.read) return false
  const { views, texts } = noted.compared
  const read = [from, noted.read].find(r => !texts.has(r))
  if (read === undefined) return false
  const view = views.get(read)
  if (view === undefined) views.set(read, comparedView(read, noted))
  else texts.set(read, blockTexts(read, view, noted))

  return true
}

/** The ids of the blocks the noted read changes from `from`, both drawn with the controller state of that moment. */
export function* fetchedIds(from: Read | null, noted: Noted, now = noted.now): PageWork<ReadonlySet<string>> {
  while (!isLate(noted, now) && comparePart(from, noted)) yield
  const { texts } = noted.compared
  const before = from && texts.get(from)
  const after = noted.read && texts.get(noted.read)
  if (!before || !after) return NONE_FETCHED

  return new Set([...after].flatMap(([id, text]) => (before.get(id) === text ? [] : [id])))
}

/**
 * The blocks a read changed between two draws. A read and the person's move can land between two draws, and what the
 * read changed is not theirs, so it moves as a publish does. The move only notes the read. `preparePart` compares the
 * two before the step that draws it, since building a session's view twice takes longer than Herdr gives a key press.
 */
export class FetchedReads {
  private drawn: { read: Read | null; at: number; before: Read | null } = { read: null, at: 0, before: null }
  private noted: Noted | null = null

  /** Notes the read `read`, which lands with a move the next draw shows. */
  note(look: Look, read: Read | null, ui: UiState, now: number): void {
    this.noted = notedRead(look, read, ui, now, this.noted?.since)
  }

  /** Runs one part of comparing the noted read with the one on screen, unless the page has waited long enough. */
  preparePart(now: number): boolean {
    const { drawn, noted } = this

    return noted !== null && !isLate(noted, now) && comparePart(drawn.read, noted)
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

    return isAnswer || noted === null ? NONE_FETCHED : yield* fetchedIds(before, noted, now)
  }
}
