import type { SessionKey } from '../../core/domain/session-tree'
import { SUBJECT_MARKS } from '../../core/view/help'
import { projectsPage, type Project } from '../../core/view/projects-page'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { ownRowOf, scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import {
  newRowsLabel,
  saysTheSame,
  stillView,
  waitingFor,
  withLiveMarks,
  type NewRows,
  type PressedRows,
} from '../../core/view/still-page'
import { button, type Block, type Button } from './blocks'
import type { PageBanner } from './draw-scoped-tree'
import type { RowSession } from './row-inputs'

/** The button that brings what waits onto All. */
export const NEW_ROWS_ID = 'all-new-rows'

/** What All was drawn from when it was last arranged, with the changes of the person's own presses since. */
export type StillPage = {
  view: ScopedView
  sessions: ReadonlyMap<SessionKey, RowSession>
  banners: PageBanner[]
}

/** The button for the rows that wait, and where they go. */
export type NewRowsButton = Pick<NewRows, 'firstId' | 'afterId'> & { button: Button }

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
  bannersOf: (view: ScopedView) => PageBanner[]
}

export type ArrangedPage = {
  /** What the page is drawn from. */
  view: ScopedView
  projects: Project[]
  order: ShownOrder
  still: StillPage
  newRows: NewRowsButton | null
  /** Its rows that closed elsewhere. */
  closed: ReadonlySet<string>
  /** What row `id` reads of a session, which for a row that holds still is what it read as it was drawn. */
  lookupFor: (id: string) => Lookup
}

const NONE: ReadonlySet<string> = new Set()

/** The steps a row offers, which its open form lists. */
const stepsOf = (session: RowSession | undefined, id: string): string =>
  JSON.stringify(ownRowOf(session?.pressed?.view ?? session?.view, id)?.actions ?? null)

/**
 * All as a draw shows it. It is arranged from what the look last read as the person comes to it, and when they ask for
 * the new rows. Until then it holds still.
 */
export function arrangedPage(o: Arranging): ArrangedPage {
  const { live, sessions, lookup, still, pressed, isMoreShown } = o
  const projectsOf = (view: ScopedView, order: ShownOrder, isOpening: boolean) => {
    const asked = o.placing === null ? [] : [o.placing]
    const alwaysShown = new Set([...o.alwaysShown(view), ...asked])
    // A page the look has drawn keeps its order, also while a session is not read yet.
    return projectsPage({ ...view, unreadSessions: 0 }, order, { alwaysShown, isMoreShown, isOpening })
  }
  const arranged = (): ArrangedPage => {
    const { projects, order } = projectsOf(live, o.order, o.isOpening)
    const page = { view: live, sessions, banners: o.bannersOf(live) }
    return { view: live, projects, order, still: page, newRows: null, closed: NONE, lookupFor: () => lookup }
  }
  if (still === null || o.isOpening || o.placing !== null) return arranged()

  const isSame = (shown: ScopedAskRow, now: ScopedAskRow) => {
    const was = still.sessions.get(shown.sessionKey)
    const is = lookup(shown.sessionKey)
    const hasSameSteps = was?.view === is?.view || stepsOf(was, shown.ask.id) === stepsOf(is, shown.ask.id)
    return hasSameSteps && saysTheSame(shown, now)
  }
  const view = stillView(still.view, { view: live, pressed, isSame })
  const { projects, order } = projectsOf(view, o.order, false)
  if (projects.length === 0) return arranged()

  const now = projectsOf(live, order, false).projects
  const { newRows, closed } = waitingFor(projects, now)
  const liveAsks = new Map(live.asks.map(row => [scopedAskId(row), row.ask]))
  const heldRows = new Set(view.asks.filter(r => liveAsks.get(scopedAskId(r)) !== r.ask).map(scopedAskId))
  const heldLookup: Lookup = key => {
    const was = still.sessions.get(key)
    const is = lookup(key)
    return was && is ? { ...is, view: was.view, pressed: was.pressed } : (is ?? was)
  }

  return {
    view,
    projects: withLiveMarks(projects, now),
    order,
    still: { ...still, view },
    newRows: newRows && {
      firstId: newRows.firstId,
      afterId: newRows.afterId,
      button: button(NEW_ROWS_ID, newRowsLabel(newRows.names), 'normal'),
    },
    closed,
    lookupFor: id => (heldRows.has(id) && !pressed.has(id) ? heldLookup : lookup),
  }
}

/** The row as it closed elsewhere: dimmed and done, at the height it had, with nothing left to press. */
export const closedElsewhere = (block: Block): Block =>
  block.kind === 'row'
    ? {
        ...block,
        isDim: true,
        mark: { text: SUBJECT_MARKS.done.mark, tone: 'muted', isRunning: false },
        buttons: block.buttons.map(b => ({ ...b, isOut: true })),
      }
    : block
