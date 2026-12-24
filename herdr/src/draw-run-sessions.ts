import type { SessionKey } from '../../core/domain/session-tree'
import {
  RUN_SESSIONS_TITLE,
  everyRunSession,
  helperNames,
  helperSessions,
  withoutLooseHelpers,
  type RunSession,
} from '../../core/view/coordinator-page'
import { withHelperNames } from '../../core/view/coordinator-status'
import { LIST_GAP_PT } from '../../core/view/layout'
import { TOP_PLACE, placeUnder, type TreePlace } from '../../core/view/scoped-cards'
import type { SessionView } from '../../core/view/session-view'
import type { Child } from '../../types'
import type { Block, StatusLine, TreeStroke } from './blocks'
import type { CoordinatorRows } from './draw-coordinator'
import { treeStrokes } from './draw-scoped-tree'

const noteOf = ({ isEnded, unread }: RunSession) => unread ?? (isEnded ? 'ended' : null)

/**
 * A session the coordinator runs, by its name alone, then the sessions it runs, one step in on the connector All's cards
 * use. A coordinator's tile is filled or outlined as its card on All is.
 */
function sessionLines(s: RunSession, place: TreePlace): StatusLine[] {
  const note = noteOf(s)
  const tree = treeStrokes(place, s.under.length > 0)
  const line: StatusLine = {
    kind: 'status',
    id: `run ${s.sessionKey}`,
    depth: place.depth,
    mark: s.mark,
    ...(s.isCoordinator ? { tile: s.isClear ? 'clear' : 'filled' } : {}),
    name: s.name,
    isBold: false,
    nameLevel: s.isEnded ? 'muted' : 'supporting',
    stall: note === null ? null : { text: note, tone: 'muted' },
    under: [],
    buttons: [],
    opens: s.sessionKey,
    ...(tree.length > 0 ? { tree } : {}),
  }

  return [line, ...linesUnder(s.under, place)]
}

const linesUnder = (sessions: readonly RunSession[], parent: TreePlace): StatusLine[] =>
  sessions.flatMap((s, n) => sessionLines(s, placeUnder(parent, n < sessions.length - 1)))

/**
 * `view` as the coordinator's page shows its Status: each helper by its session's name, and none that serves no work
 * there and has a line among the sessions it runs.
 */
export function coordinatorStatus(
  view: SessionView,
  children: readonly Child[],
  { sessions, host, terminals }: CoordinatorRows,
): SessionView {
  const run = new Set(sessions.flatMap(everyRunSession).map(s => s.sessionKey))
  const helpers = helperSessions(children, host, terminals)
  const listed = new Set([...helpers].flatMap(([id, key]) => (run.has(key) ? [id] : [])))
  const page = withHelperNames(view.statusPage, children, helperNames(helpers, sessions))

  return { ...view, statusPage: withoutLooseHelpers(page, listed) }
}

/** Which row of a drawn Status shows each session under the coordinator, by the row's id. */
function sessionsInStatus(
  blocks: readonly Block[],
  view: SessionView,
  children: readonly Child[],
  { sessions, host, terminals }: CoordinatorRows,
): ReadonlyMap<string, RunSession> {
  const drawn = new Map(blocks.map(b => [b.id, b]))
  const every = new Map(sessions.flatMap(everyRunSession).map(s => [s.sessionKey, s]))
  const placeOf = new Map(
    (view.statusPage.goal?.milestones ?? []).flatMap(m => (m.subject ? [[m.subject.id, m.id]] : [])),
  )
  const helpers = helperSessions(children, host, terminals)

  return new Map(
    children.flatMap((child): [string, RunSession][] => {
      const key = helpers.get(child.id)
      const session = key === undefined ? undefined : every.get(key)
      if (session === undefined) return []
      if (drawn.has(child.id)) return [[child.id, session]]
      const subject = child.subjectId === null ? undefined : drawn.get(placeOf.get(child.subjectId) ?? child.subjectId)
      const isAlone = children.filter(c => c.subjectId === child.subjectId).length === 1
      const isSubjectItsRow = isAlone && subject?.kind === 'status' && subject.fold === undefined
      return isSubjectItsRow ? [[subject.id, session]] : []
    }),
  )
}

/** `sessions` without those the Status lists under a piece of work, at any depth. */
const withoutShown = (sessions: readonly RunSession[], shown: ReadonlySet<SessionKey>): RunSession[] =>
  sessions.filter(s => !shown.has(s.sessionKey)).map(s => ({ ...s, under: withoutShown(s.under, shown) }))

/** The place of a drawn Status row, read from the connectors beside it. */
function placeIn({ depth, tree = [] }: StatusLine): TreePlace {
  if (depth === 0) return TOP_PLACE
  const goesOn = (at: number) => tree.some(s => s.depth === at && (s.is === 'mid' || s.is === 'past'))

  return {
    depth,
    branch: goesOn(depth - 1) ? 'mid' : 'last',
    ancestorHasMore: Array.from({ length: depth - 1 }, (_, at) => goesOn(at)),
  }
}

/** The connectors of a line whose first column is a milestone's path, which draws its own line there. */
const besidePath = (tree: readonly TreeStroke[]): TreeStroke[] =>
  tree.flatMap(s => (s.depth > 0 ? [s] : s.is === 'past' ? [] : [{ depth: 0, is: 'arm' as const }]))

/** `blocks` with `sessions` one step in under the row `id`, after the rows it already has under it. */
function withLinesUnder(blocks: Block[], id: string, sessions: readonly RunSession[]): Block[] {
  const at = blocks.findIndex(b => b.id === id)
  const parent = blocks[at]
  if (parent?.kind !== 'status' || sessions.length === 0) return blocks
  const { depth, path } = parent
  const isUnder = (b: Block) => (b.kind === 'status' || b.kind === 'note') && b.depth > depth
  const next = blocks.findIndex((b, n) => n > at && !isUnder(b))
  const end = next === -1 ? blocks.length : next
  const pathLine = path === undefined ? null : path.is === 'work' ? path.line : path.below
  const isOnPath = depth === 0 && pathLine !== null
  const lines = linesUnder(sessions, placeIn(parent)).map((line): Block => ({
    ...line,
    gapAbove: LIST_GAP_PT,
    ...(pathLine === null ? {} : { path: { is: 'work', line: pathLine } }),
    ...(parent.isAtText ? { isAtText: true } : {}),
    ...(isOnPath ? { tree: besidePath(line.tree ?? []) } : {}),
  }))
  const isDownDrawn = isOnPath || parent.tree?.some(s => s.depth === depth && s.is === 'down') === true
  const above = isDownDrawn ? parent : { ...parent, tree: [...(parent.tree ?? []), { depth, is: 'down' as const }] }
  const between = blocks.slice(at + 1, end).map((b): Block => {
    if ((b.kind !== 'status' && b.kind !== 'note') || b.tree === undefined) return b
    return { ...b, tree: b.tree.map(s => (s.depth === depth && s.is === 'last' ? { depth, is: 'mid' } : s)) }
  })

  return [...blocks.slice(0, at), above, ...between, ...lines, ...blocks.slice(end)]
}

/**
 * A coordinator's Status with the sessions it runs at its end. A helper the Status lists under a piece of work opens its
 * page from that row, with the sessions it runs under it, and the list at the end leaves it out, so each session shows
 * once.
 */
export function withRunSessions(
  blocks: readonly Block[],
  view: SessionView | null,
  children: readonly Child[],
  under: CoordinatorRows,
): Block[] {
  const listed = view === null ? new Map<string, RunSession>() : sessionsInStatus(blocks, view, children, under)
  const shown = new Set([...listed.values()].map(s => s.sessionKey))
  const linked = blocks.map((b): Block => {
    const session = listed.get(b.id)
    if (session === undefined || b.kind !== 'status') return b
    const note = noteOf(session)
    const isMarkedWaiting = b.mark?.tone === 'needsYou'
    return {
      ...b,
      opens: session.sessionKey,
      mark: session.isWaiting && !isMarkedWaiting ? session.mark : b.mark,
      stall: b.stall ?? (note === null ? null : { text: note, tone: 'muted' }),
    }
  })
  const drawn = [...listed].reduce((bs, [id, s]) => withLinesUnder(bs, id, withoutShown(s.under, shown)), linked)
  const others = withoutShown(under.sessions, shown)
  if (others.length === 0) return drawn

  return [
    ...drawn,
    { kind: 'gap', id: 'gap run sessions' },
    { kind: 'rule', id: 'run sessions', text: RUN_SESSIONS_TITLE },
    ...others.flatMap(s => sessionLines(s, TOP_PLACE)),
  ]
}
