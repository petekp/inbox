import type { SessionKey } from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import { SUBJECT_MARKS } from '../../core/view/help'
import { projectsPage, type Project, type ProjectRow } from '../../core/view/projects-page'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { ownRowOf, scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import {
  newRowsLabel,
  pressesGoingOn,
  saysTheSame,
  stillView,
  waitingFor,
  withLiveMarks,
  type NewRows,
  type PressedRows,
} from '../../core/view/still-page'
import { button, type Block, type Button } from './blocks'
import { bannerBlocks, type PageBanner } from './draw-scoped-tree'
import { withEnded, type NoticedSession } from './notice-banner'
import type { RowSession } from './row-inputs'

/** The button that brings what waits onto All. */
export const NEW_ROWS_ID = 'all-new-rows'

/** What All was drawn from when it was last arranged, with the changes of the person's own presses since. */
export type StillPage = {
  view: ScopedView
  /** The session each ask was last drawn from, by the row's id. */
  drawnFrom: ReadonlyMap<string, RowSession>
  banners: PageBanner[]
}

/** The button for the rows that wait, and where they go. With no such row, it is for the notice `firstId`. */
export type NewRowsButton = Pick<NewRows, 'firstId' | 'afterId'> & { button: Button; isRow: boolean }

type Lookup = (key: SessionKey) => RowSession | undefined

type Arranging = {
  live: ScopedView
  sessions: ReadonlyMap<SessionKey, RowSession>
  lookup: Lookup
  still: StillPage | null
  pressed: PressedRows
  order: ShownOrder
  /** Whether the person comes to the page with this draw, which sorts it afresh. */
  isOpening: boolean
  /** The new row the person asked for, which puts every new row in its place, or null. */
  placing: string | null
  isMoreShown: (sessionKey: string) => boolean
  alwaysShown: (view: ScopedView) => ReadonlySet<string>
  /** Chooses the row to open from every row of the page, those behind a goal's line too. */
  pick: (view: ScopedView, rows: readonly ProjectRow[]) => string | null
  bannersOf: (view: ScopedView) => PageBanner[]
}

type ArrangedPage = {
  /** What the page is drawn from. */
  view: ScopedView
  projects: Project[]
  pickedId: string | null
  order: ShownOrder
  still: StillPage
  /** Its notices, with the ones that are over marked so. */
  banners: PageBanner[]
  newRows: NewRowsButton | null
  /** Its rows that closed elsewhere. */
  closed: ReadonlySet<string>
  /** The person's presses after this draw. */
  pressed: PressedRows
  /** What row `id` reads of a session, which for a row that holds still is what it read as it was drawn. */
  lookupFor: (id: string) => Lookup
}

const NONE: ReadonlySet<string> = new Set()

function noticedState(session: RowSession | undefined): NoticedSession {
  if (session === undefined || session.ended) return 'quiet'
  const { read, unreachable } = session.held
  if (unreachable !== null || unreadableOf(read) !== null) return 'faulty'
  if (read?.is !== 'read') return 'quiet'
  return read.isNotTakingPresses ? 'faulty' : 'working'
}

/** Whether an answer can reach the session now. */
export const isReached = (session: RowSession | undefined): boolean => noticedState(session) !== 'faulty'

/** The steps a row offers, which its open form lists. */
const stepsOf = (session: RowSession | undefined, id: string): string => {
  const actions = ownRowOf(session?.pressed?.view ?? session?.view, id)?.actions ?? []
  const steps = actions.filter(a => a.press.action === 'step' || a.press.action === 'previews')

  return JSON.stringify(steps.map(a => [a.press, a.label, a.emphasis, a.kind]))
}

/** The rows with a press that still waits for its agent. */
const rowsOut = (sessions: ReadonlyMap<SessionKey, RowSession>): ReadonlySet<string> =>
  new Set([...sessions].flatMap(([key, { queue }]) => queue.outs.map(o => `scoped:${key}/${o.rowId}`)))

/** Whether notice `b` names only sessions that `shown`, the same notice on the page, names too, and fewer of them. */
const namesFewer = (b: PageBanner, shown: PageBanner): boolean =>
  b.sessionKeys.length < shown.sessionKeys.length && b.sessionKeys.every(key => shown.sessionKeys.includes(key))

/**
 * The button for a notice that came or changed since the page was arranged, or null. A notice that only lost sessions
 * says nothing new.
 */
function newNoticeOf(shown: readonly PageBanner[], live: readonly PageBanner[]): NewRowsButton | null {
  const isNew = (b: PageBanner) => {
    const last = shown.find(s => s.id === b.id)
    return last === undefined || ((b.lead !== last.lead || b.body !== last.body) && !namesFewer(b, last))
  }
  const [first] = bannerBlocks(live.filter(isNew))

  return first
    ? { firstId: first.id, afterId: null, button: button(NEW_ROWS_ID, 'New notice', 'normal'), isRow: false }
    : null
}

/**
 * All as a draw shows it. It is arranged from what the look last read as the person comes to it, and when they ask for
 * the new rows. Until then it holds still.
 */
export function arrangedPage(o: Arranging): ArrangedPage {
  const { sessions, lookup, still, isMoreShown } = o
  const projectsOf = (view: ScopedView, order: ShownOrder, isOpening: boolean) => {
    const asked = o.placing === null ? [] : [o.placing]
    const alwaysShown = new Set([...o.alwaysShown(view), ...asked])
    const pick = (rows: readonly ProjectRow[]) => o.pick(view, rows)
    // A page the look has drawn keeps its order, also while a session is not read yet.
    return projectsPage({ ...view, unreadSessions: 0 }, order, { alwaysShown, isMoreShown, isOpening, pick })
  }
  const arranged = (): ArrangedPage => {
    const { live } = o
    const { projects, order, pickedId } = projectsOf(live, o.order, o.isOpening)
    const drawnFrom = new Map(
      live.asks.flatMap(row => {
        const session = sessions.get(row.sessionKey)
        return session ? [[scopedAskId(row), session] as const] : []
      }),
    )
    const banners = o.bannersOf(live)
    return {
      view: live,
      projects,
      pickedId,
      order,
      still: { view: live, drawnFrom, banners },
      banners,
      newRows: null,
      closed: NONE,
      pressed: pressesGoingOn(o.pressed),
      lookupFor: () => lookup,
    }
  }
  if (still === null || o.isOpening || o.placing !== null) return arranged()

  const { live } = o
  const isSame = (shown: ScopedAskRow, now: ScopedAskRow) => {
    const { id } = shown.ask
    const was = still.drawnFrom.get(scopedAskId(shown))
    const is = lookup(shown.sessionKey)
    const hasSameSteps = was === undefined || was.view === is?.view || stepsOf(was, id) === stepsOf(is, id)
    return hasSameSteps && saysTheSame(shown, now)
  }
  const out = rowsOut(sessions)
  const { view, held, pressed } = stillView(still.view, {
    view: live,
    pressed: o.pressed,
    isSame,
    isOut: id => out.has(id),
  })
  const { projects, order, pickedId } = projectsOf(view, o.order, false)
  if (projects.length === 0) return arranged()

  const now = projectsOf(live, order, false).projects
  const drawnFrom = new Map(
    view.asks.flatMap(row => {
      const id = scopedAskId(row)
      const session = held.has(id) ? still.drawnFrom.get(id) : lookup(row.sessionKey)
      return session ? [[id, session] as const] : []
    }),
  )
  const { newRows, closed } = waitingFor(projects, now, held)
  const liveBanners = o.bannersOf(live)
  const { label, end } = newRowsLabel(newRows?.names ?? [])
  const lookupFor =
    (id: string): Lookup =>
    key => {
      const was = held.has(id) ? drawnFrom.get(id) : undefined
      const is = lookup(key)
      return was && is ? { ...is, view: was.view, pressed: was.pressed } : (is ?? was)
    }

  return {
    view,
    projects: withLiveMarks(projects, now),
    pickedId,
    order,
    still: { ...still, view, drawnFrom },
    banners: withEnded(still.banners, liveBanners, key => noticedState(lookup(key))),
    newRows: newRows
      ? {
          firstId: newRows.firstId,
          afterId: newRows.afterId,
          button: { ...button(NEW_ROWS_ID, label, 'normal'), labelEnd: end },
          isRow: true,
        }
      : newNoticeOf(still.banners, liveBanners),
    closed,
    pressed,
    lookupFor,
  }
}

/**
 * The row or PR as it closed elsewhere: dimmed and done, at the height it had, with nothing left to send. Words the
 * person typed on it stay to read, in its open field or, with `hasDraft`, behind Reply.
 */
export function closedElsewhere(block: Block, hasDraft: boolean): Block {
  if (block.kind !== 'row' && block.kind !== 'pr') return block
  const opensDraft = (b: Button) => hasDraft && b.does.is === 'type'
  const buttons = block.buttons.map(b => (opensDraft(b) ? b : { ...b, isOut: true }))
  if (block.kind === 'pr') return { ...block, buttons, status: block.status && { ...block.status, tone: 'muted' } }
  const { field } = block

  return {
    ...block,
    isDim: true,
    mark: { text: SUBJECT_MARKS.done.mark, tone: 'muted', isRunning: false },
    buttons,
    field: field && { ...field, buttons: field.buttons.map(b => (b.does.is === 'send' ? { ...b, isOut: true } : b)) },
  }
}
