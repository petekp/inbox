import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { buildSessionTree, type SessionKey } from '../../core/domain/session-tree'
import { namedIn } from '../../core/view/go-there'
import { NOT_NOW_KEY } from '../../core/view/help'
import { projectList, type ListedProject } from '../../core/view/project-list'
import { askedBy, PUT_AWAY_COPY, sessionOf, type PutAway } from '../../core/view/put-away'
import type { CardRow } from '../../core/view/scoped-cards'
import { scopedAskMark } from '../../core/view/scoped-plan'
import { buildScopedView, type ScopedAskRow } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { Result } from '../app.contract'
import type { ListedSessions } from './federation'
import { atomicWrite, publicReceipt, type Receipt, type SavedReceipt } from './receipt-store'
import { bridgePutAway, type PutAwayPress } from './put-away'
import { stopFeedbackOf } from './resume-all'
import { NO_VIEWER_FILE } from './device-effects'
import { joinedPoints } from './points-view'
import { toneColor } from './row-view'
import { askRowToInboxRow, type ScopedRow } from './scoped-actions'
import { registerScopedActions, type ScopedActionTarget } from './scoped-targets'
import { latestSessions, ownKeyIn, type SessionsRead } from './sessions-read'

type Line = Result<'loadInbox'>['projects'][number]
type Button = ScopedRow['actions'][number]

/**
 * The person's projects as the empty tabs of one page list them. `isOverList` says that the page is one session's, so
 * the text over the list speaks of that session.
 */
type PageProjects = { projects: Line[]; points: Result<'loadInbox'>['points']; isOverList: boolean }

/** The projects of a page, which are listed only once a tab of it turns out to be empty. */
export type ProjectSource = {
  /** Whether the person has a listed row open there, which stays also over a tab's own rows. */
  hasOpenRow: boolean
  /** Null while the sessions are not read. */
  list: () => PageProjects | null
}

/** What the list reads of the sessions. */
type Read = Omit<SessionsRead, 'withoutInboxKeys' | 'herdrHomes'>

/** The page that lists the projects, as one device shows it. */
type ListPage = {
  /** The id a client opens the page by. */
  id: string
  viewer: string
  /** The listed row the person has open there, or ''. */
  openRow: string
}

/** A device that has not read its page for this long has left it, so its next read lists the projects afresh. */
export const LEFT_MS = 60_000

/** How long a list is sorted again as the first reads of sessions end, before it holds its order without the rest. */
const FIRST_READS_MS = 3_000

/** How long a press can still act on a button of a page that no device reads any more. */
const OFFERED_MS = 3_600_000

/** A list as a device shows it since `since`. Once it `isHeld`, its order stays. */
type Shown = { pageId: string; projects: readonly ListedProject[]; since: number; isHeld: boolean; at: number }
const shownBy = new Map<string, Shown>()

function shownBefore({ id, viewer }: ListPage, now: number): Shown | null {
  for (const [key, shown] of shownBy) if (now - shown.at > LEFT_MS) shownBy.delete(key)
  const shown = shownBy.get(viewer)
  return shown?.pageId === id ? shown : null
}

type Offer = PutAwayPress & { page: ListPage; at: number }
const offers = new Map<string, Offer>()

/** The device that put each row away, by the row's id. Only there does the row keep its place for a moment, with Undo. */
const putAwayOn = new Map<string, string>()

/** The button of a Not now or its Undo, which `resolvePutAway` finds by its key. */
function putAwayButton(is: PutAwayPress['is'], row: CardRow, page: ListPage, now: number): Button {
  const isUndo = is === 'undo'
  const press = { is, row: { id: row.id, sessionKey: sessionOf(row), asked: askedBy(row) } }
  const key = createHash('sha256')
    .update(JSON.stringify([page.id, page.viewer, press]))
    .digest('hex')
  offers.set(key, { ...press, page, at: now })

  return {
    key,
    label: isUndo ? PUT_AWAY_COPY.undo : PUT_AWAY_COPY.notNow,
    emphasis: isUndo ? 'normal' : 'quiet',
    primary: false,
    out: false,
    disabled: false,
    input: false,
    opensFile: false,
    ...NO_VIEWER_FILE,
    reason: '',
    command: isUndo ? 'undo' : 'not-now',
    icon: '',
    hotkey: isUndo ? '' : NOT_NOW_KEY,
    pendingText: '',
  }
}

const withNotNow = (shown: ScopedRow, notNow: Button): ScopedRow => {
  const withIt = (buttons: Button[]) => [...buttons, notNow]

  return {
    ...shown,
    actions: withIt(shown.actions),
    shownActions: withIt(shown.shownActions),
    allActions: withIt(shown.allActions),
  }
}

/** The row in the place it had, just after Not now, with its Undo. */
const settledRow = (shown: ScopedRow, undoButton: Button): ScopedRow => {
  const undo = [undoButton]
  return {
    ...shown,
    state: 'settled',
    hasTree: false,
    feedback: PUT_AWAY_COPY.settled,
    feedbackTone: '',
    waiting: false,
    actions: undo,
    shownActions: undo,
    allActions: undo,
    options: [],
    allOptions: [],
  }
}

const RESTING_MARKS = {
  working: { text: '●', tone: 'working' },
  idle: { text: '', tone: null },
  done: { text: '✓', tone: 'muted' },
} as const

function markOf({ row, state }: ListedProject): { text: string; tone: Parameters<typeof toneColor>[0] } {
  if (row) return row.is === 'agent' ? row.agent.mark : scopedAskMark(row.row)
  return RESTING_MARKS[state === 'working' || state === 'done' ? state : 'idle']
}

/** `listedOn` for page `page`, ready to run. `pageKey` is the session the page is of, or null for All. */
export async function projectsOnPage(read: Read, pageKey: SessionKey | null, page: ListPage, now = Date.now()) {
  const away = await bridgePutAway.read()
  return {
    hasOpenRow: page.openRow !== '',
    list: () => listedOn(read, pageKey, page, away, now),
  } satisfies ProjectSource
}

/** Every project of the person as page `page` lists them, from one read of their sessions. */
function listedOn(
  read: Read,
  pageKey: SessionKey | null,
  page: ListPage,
  away: readonly PutAway[],
  now: number,
): PageProjects {
  const view = buildScopedView({
    summaries: read.summaries,
    scope: { kind: 'all' },
    degradedSources: read.degraded,
    unreadSessionKeys: read.unreadSessionKeys,
    readFailedKeys: read.readFailedKeys,
  })
  const isSettling = (r: PutAway) => now - r.at < SETTLED_MS && putAwayOn.get(r.id) === page.viewer
  const settling = new Set(away.filter(isSettling).map(r => r.id))
  const shown = shownBefore(page, now)
  const since = shown?.since ?? now
  const isSorting = shown === null || (!shown.isHeld && now - since < FIRST_READS_MS)
  const { projects, gone } = projectList(view, pageKey ?? '', {
    last: shown?.projects,
    isSorting,
    inUse: new Set([...settling, ...(page.openRow ? [page.openRow] : [])]),
    putAway: away,
  })
  const hasReadAll = read.startedAt >= since && read.unreadSessionKeys.length === 0
  shownBy.set(page.viewer, { pageId: page.id, projects, since, isHeld: !isSorting || hasReadAll, at: now })
  const putAwayBefore = new Set(away.filter(r => r.at < read.startedAt).map(r => r.id))
  void bridgePutAway.forget(gone.filter(id => putAwayBefore.has(id))).catch(() => undefined)
  for (const [key, { page: on, at }] of offers) {
    const isReplaced = on.id === page.id && on.viewer === page.viewer
    if (isReplaced || now - at > OFFERED_MS) offers.delete(key)
  }

  const summaryOf = new Map(read.summaries.map(s => [s.sessionKey, s]))
  const sessions = { namedBy: namedIn(buildSessionTree(read.summaries)), idOf: read.idOfSessionKey }
  const actions = new Map<string, ScopedActionTarget>()
  const points: PageProjects['points'] = { sessions: [], rows: [] }
  const rowOf = (row: ScopedAskRow): ScopedRow => {
    const summary = summaryOf.get(row.sessionKey)
    return {
      ...askRowToInboxRow(row, read.idOfSessionKey(row.sessionKey), actions, now, {
        scopeId: page.id,
        readOnly: summary !== undefined && read.isReadOnlySession(summary),
        expectedDigest: read.expectedDigestOf(row.sessionKey, row.ask.id),
        own: read.ownRowOf(row.sessionKey, row.ask.id),
        sessions,
        points,
        localHost: hostname(),
      }),
      ...stopFeedbackOf(page.id, row),
    }
  }
  const idOf = (key: SessionKey | null) => (key === null ? '' : key === pageKey ? page.id : read.idOfSessionKey(key))
  const lines = projects.map((project, n): Line => {
    const { id, name, owner, label, words, line, isQuiet, isOneLine, opens, row } = project
    const isEnded = opens === null
    const mark = markOf(project)
    const shown = row?.is === 'ask' ? rowOf(row.row) : null
    const isPutAwayNow = row !== null && settling.has(row.id)
    const rowShown = () => {
      if (!row || !shown) return []
      const button = putAwayButton(isPutAwayNow ? 'undo' : 'not-now', row, page, now)
      return [isPutAwayNow ? settledRow(shown, button) : withNotNow(shown, button)]
    }

    return {
      id,
      name,
      owner: owner ?? '',
      label,
      words,
      mark: mark.text,
      markColor: toneColor(mark.tone),
      line: line?.isReached ? ['reached'] : [...(line?.steps ?? [])],
      isQuiet: isQuiet || isEnded,
      startsGroup: n > 0 && projects[n - 1]?.isQuiet !== isQuiet,
      isOneLine,
      opens: idOf(row?.is === 'agent' ? sessionOf(row) : opens),
      rows: rowShown(),
    }
  })
  registerScopedActions(actions)

  return { projects: lines, points: joinedPoints(points), isOverList: pageKey !== null && lines.length > 0 }
}

/** The projects for the page of the session a client opens by `page.id`. Only listing them reads the other sessions. */
export async function projectsForSession(
  page: ListPage,
  listed: () => Promise<ListedSessions>,
): Promise<ProjectSource> {
  const away = await bridgePutAway.read()
  const list = () => {
    const read = latestSessions(listed)
    const ownKey = read && ownKeyIn(read, page.id)
    return read && ownKey !== null ? listedOn(read, ownKey, page, away, Date.now()) : null
  }

  return { hasOpenRow: page.openRow !== '', list }
}

export function resolvePutAway(key: string, pageId: string | undefined): Offer | undefined {
  const offer = offers.get(key)
  return offer && offer.page.id === pageId ? offer : undefined
}

/** Puts a row away or brings it back, which changes only this helper's lists, so its receipt is final at once. */
export async function publishPutAway(
  id: string,
  path: string,
  request: { key: string; text: string; session?: string },
  { is, row, page }: Offer,
): Promise<Receipt> {
  if (is === 'not-now') putAwayOn.set(row.id, page.viewer)
  else putAwayOn.delete(row.id)
  await bridgePutAway.press({ is, row })
  const saved: SavedReceipt = {
    ok: true,
    id,
    state: 'confirmed',
    error: '',
    key: request.key,
    text: request.text,
    session: request.session ?? '',
    submittedAt: Date.now(),
    press: { action: 'dismiss', id: row.id },
  }
  await atomicWrite(path, JSON.stringify(saved))
  return publicReceipt(saved)
}
