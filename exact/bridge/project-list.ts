import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { buildSessionTree, type SessionKey } from '../../core/domain/session-tree'
import { namedIn } from '../../core/view/go-there'
import { NOT_NOW_KEY } from '../../core/view/help'
import { projectList, type ListedProject } from '../../core/view/project-list'
import { askedBy, PUT_AWAY_COPY, sessionOf, type PutAway } from '../../core/view/put-away'
import type { CardRow } from '../../core/view/scoped-cards'
import { buildScopedView, type ScopedAskRow } from '../../core/view/scoped-view'
import { SETTLED_MS, waitsForQuiet } from '../../core/view/timing'
import type { Result } from '../app.contract'
import type { ListedSessions } from './federation'
import { atomicWrite, publicReceipt, type Receipt, type SavedReceipt } from './receipt-store'
import { bridgePutAway, type PutAwayPress } from './put-away'
import { stopFeedbackOf } from './resume-all'
import { inlineParts } from './row-view'
import { NO_VIEWER_FILE } from './device-effects'
import { LEFT_MS, visitOn } from './page-visits'
import { joinedPoints } from './points-view'
import type { ScopedRow } from './scoped-actions'
import { drawnAskRow, settledOn } from './scoped-settled'
import { registerScopedActions, type ScopedActionTarget } from './scoped-targets'
import { latestSessions, ownKeyIn, readAfterPress, type SessionsRead } from './sessions-read'
import { iconNameOf, refreshIcons, sidebarHome } from './space-icons'
import { spentUndoButton } from './spent-undo'

type Line = Result<'loadInbox'>['projects'][number]
type Button = ScopedRow['actions'][number]

/** The person's projects as the empty tabs of one page list them. */
type PageProjects = { projects: Line[]; points: Result<'loadInbox'>['points'] }

/** The projects of a page, which are listed only once a tab of it turns out to be empty. */
export type ProjectSource = {
  /** Whether the page is one session's, so the text over the list speaks of that session. */
  isOfSession: boolean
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

/** What a device draws for a project: its picture, else its letter, or neither while the pictures are not read. */
function iconOf({ space, letter }: ListedProject): Pick<Line, 'icon' | 'letter'> {
  const icon = iconNameOf(space)

  return icon === null ? { icon: '', letter: '' } : { icon, letter }
}

/** `listedOn` for page `page`, ready to run. `pageKey` is the session the page is of, or null for All. */
export async function projectsOnPage(read: Read, pageKey: SessionKey | null, page: ListPage, now = Date.now()) {
  const away = await bridgePutAway.read()
  return {
    isOfSession: pageKey !== null,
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
  void refreshIcons(sidebarHome)
  const visit = visitOn(page)
  const listInput = visit?.listInput ?? null
  const view = buildScopedView({
    summaries: read.summaries,
    settled: settledOn(read.settledSources, visit, now),
    scope: { kind: 'all' },
    degradedSources: read.degraded,
    unreadSessionKeys: read.unreadSessionKeys,
    readFailedKeys: read.readFailedKeys,
  })
  const isUndoOver = (at: number) => now >= at + SETTLED_MS
  const listUse = { listInput, pressOutSince: null, now }
  const isSettling = ({ id, at }: PutAway) =>
    putAwayOn.get(id) === page.viewer && (!isUndoOver(at) || waitsForQuiet(at + SETTLED_MS, listUse))
  const settling = new Map(away.filter(isSettling).map(r => [r.id, r.at]))
  const shown = shownBefore(page, now)
  const since = shown?.since ?? now
  const isSorting = shown === null || (!shown.isHeld && now - since < FIRST_READS_MS)
  const { projects, gone } = projectList(view, pageKey, {
    last: shown?.projects,
    isSorting,
    inUse: new Set([...settling.keys(), ...(page.openRow ? [page.openRow] : [])]),
    isListInUse: waitsForQuiet(now, listUse),
    putAway: away,
    spaceOf: read.spaceOf,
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
  const rowOf = (row: ScopedAskRow, openLead: string): ScopedRow => {
    const summary = summaryOf.get(row.sessionKey)
    return {
      ...drawnAskRow(row, read.idOfSessionKey(row.sessionKey), actions, now, {
        scopeId: page.id,
        readOnly: summary !== undefined && read.isReadOnlySession(summary),
        expectedDigest: read.expectedDigestOf(row.sessionKey, row.ask.id),
        own: read.ownRowOf(row.sessionKey, row.ask.id),
        sessions,
        points,
        openLead,
        localHost: hostname(),
      }),
      ...stopFeedbackOf(page.id, row),
    }
  }
  const lines = projects.map((project): Line => {
    const { id, name, label, words, row, isUnread, hasLeft } = project
    const isWaiting = !isUnread && !hasLeft
    const opensElsewhere = row.is === 'agent' && isWaiting && sessionOf(row) !== pageKey
    const putAwayAt = settling.get(row.id)
    const rowShown = () => {
      if (row.is === 'agent' || !isWaiting) return []
      const shown = rowOf(row.row, name)
      if (row.row.settled) return [shown]
      if (putAwayAt === undefined) return [withNotNow(shown, putAwayButton('not-now', row, page, now))]
      const undo = isUndoOver(putAwayAt)
        ? spentUndoButton(`spent ${row.id}`, PUT_AWAY_COPY.undo)
        : putAwayButton('undo', row, page, now)
      return [settledRow(shown, undo)]
    }

    return {
      id,
      name,
      label,
      words: inlineParts(words),
      isUnread,
      ...iconOf(project),
      opens: opensElsewhere ? read.idOfSessionKey(sessionOf(row)) : '',
      rows: rowShown(),
    }
  })
  registerScopedActions(actions)

  return { projects: lines, points: joinedPoints(points) }
}

/** The projects for the page of the session a client opens by `page.id`. Only listing them reads the other sessions. */
export async function projectsForSession(
  page: ListPage,
  listed: () => Promise<ListedSessions>,
): Promise<ProjectSource> {
  const isListShown = shownBefore(page, Date.now()) !== null
  if (isListShown) await readAfterPress(listed)
  const away = await bridgePutAway.read()
  const list = () => {
    const read = latestSessions(listed)
    const ownKey = read && ownKeyIn(read, page.id)
    return read && ownKey !== null ? listedOn(read, ownKey, page, away, Date.now()) : null
  }

  return { isOfSession: true, hasOpenRow: page.openRow !== '', list }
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
