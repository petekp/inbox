import type { Scope, SessionKey, SessionTree } from '../../core/domain/session-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { SameFindings } from '../../core/view/same-findings'
import type { PressedRow } from '../../core/view/still-page'
import type { SettledRow } from '../../core/view/scoped-settled'
import type { ShownTab } from '../../core/view/tabs'
import type { LocalResult } from '../../types'
import type { CachedSession } from './cached-session'
import type { DrawnProjects, ListUse } from './draw-project-list'
import type { HerdrProvider } from './herdr-provider'
import type { RowOut } from './out'
import type { PressQueue } from './press-queue'
import type { PutAwayDraw } from './put-away'
import type { ResumeAllDraw } from './resume-all'
import type { Sessions } from './scope'
import type { SettledBySession, SettledViews } from './settled-views'
import type { SpaceIconsDraw } from './space-icons'
import type { StillInputs } from './still-list'

type Listed = ReturnType<HerdrProvider['list']>
type RowQueue = Readonly<Pick<PressQueue, 'lines'>> & { readonly outs: readonly RowOut[] }

/** What a list's rows read of a session. The provider changes a `CachedSession` in place, so a draw copies these. */
export type RowSession = Readonly<
  Pick<
    CachedSession,
    | 'homeKey'
    | 'terminal'
    | 'machine'
    | 'ended'
    | 'held'
    | 'readable'
    | 'view'
    | 'pressed'
    | 'summary'
    | 'summarized'
    | 'askedAtResponse'
    | 'pointDrafts'
  >
> & { readonly queue: RowQueue }

/** Where a session's page draws rows of other sessions: those of the sessions it runs, and those in the list of projects. */
export type TabRows = {
  /** The tab it shows, which has only its own rows built. */
  tab: ShownTab
  /** Whether the page has a row of its own there, which the cursor is on until the person moves it. */
  hasOwnRow: boolean
  /**
   * That row when the cursor went to it by itself, else null. Unless the page's own agent stopped for it, a question that
   * stopped a session the page runs opens in its place.
   */
  ownRow: string | null
  /** Whether the page's session runs others, whose rows it draws among its own. */
  hasRuns: boolean
  /**
   * What it draws of the person's projects: none, only the rows the person uses, on a tab with nothing of the page's
   * session the whole list, or under the message of a page that can't show its own session the rows kept there.
   */
  projectsUse: 'none' | 'kept' | 'under-message' | 'all'
}

/**
 * Everything the blocks of a `ScopedList` are built from, apart from the clock, which `RowClock` reads. What
 * painting them reads is read again in every draw, and is no part of a block: the width, theme, hover and focus, the
 * marks that run and the time left on a button.
 */
export type RowInputs = TabRows &
  StillInputs & {
    scope: Scope
    listed: Listed
    tree: SessionTree
    /** The findings of two sessions that name the same fault. */
    same: SameFindings
    rowless: readonly SessionKey[]
    sessions: ReadonlyMap<SessionKey, RowSession>
    /** The rows a press settled that keep their place. */
    settled: SettledBySession
    /** The rows an Undo opened again, which All shows past a goal's three rows. */
    broughtBack: ReadonlySet<string>
    /** The session on the terminal the look follows, whose rows offer no way to its terminal. */
    followedKey: SessionKey | null
    selectedKey: string | null
    /** The page's own row that opened by itself in the last finished draw. It stays open while the person is there. */
    heldOwnRow: string | null
    typing: string | null
    collapsedRows: ReadonlySet<string>
    /** The row put off last, from which the cursor goes on, or null once the person moved it. */
    passing: string | null
    /** The rows whose long list of answers shows in full. */
    optionsShown: ReadonlySet<string>
    expandedFolds: ReadonlySet<string>
    /** The order of All the last finished draw showed. */
    shownOrder: ShownOrder
    /** Whether this draw sorts the list afresh, as the person comes to it or sees it again. */
    isOpening: boolean
    pressErrors: ReadonlyMap<string, string>
    localResults: ReadonlyMap<string, LocalResult>
    /** The rows whose result shows whatever its age. */
    resultsInUse: ReadonlySet<string>
    drafts: ReadonlyMap<string, string>
    resumeAll: ResumeAllDraw
    /** The rows of the last finished draw, which say where the cursor of a row that closed goes. */
    lastRowIds: readonly string[]
    /** The list of projects as the last finished draw that had it showed it. */
    lastProjects: DrawnProjects
    /** The rows of other sessions the person put away from the empty tabs. */
    putAway: PutAwayDraw
    /** Whether the person uses the list, which holds each project in place until they stop. */
    listUse: ListUse
    icons: SpaceIconsDraw
  }

export function sessionInputs(
  { summaries, degraded, unread, terminals, tree, followedKey, same, rowless }: Sessions,
  provider: HerdrProvider,
  settled: SettledViews,
) {
  const sessions = new Map<SessionKey, CachedSession>()
  for (const { sessionKey } of summaries) {
    const entry = provider.entryOf(sessionKey)
    if (entry) sessions.set(sessionKey, entry)
  }
  return {
    listed: { summaries, degraded, unread, terminals },
    sessions,
    tree,
    same,
    rowless,
    followedKey,
    settled: settled.rowsBySession(sessions.values()),
    broughtBack: settled.broughtBack,
  }
}

/** How a draw keeps an input that changes in place, and whether an input is the same as the one kept. */
type Rule<T> = { keep?: (value: T) => T; isSame: (kept: T, now: T) => boolean }
type Rules<T> = { readonly [K in keyof T]-?: Rule<T[K]> }

/** For a plain value, and for a record that is replaced whenever it changes and never changed in place. */
const replaced = { isSame: (kept: unknown, now: unknown) => kept === now }

/**
 * For what the store keeps of a session. Another pane's read can change it at any time, and `summarized` changes once
 * this pane has heard, outside a draw.
 */
const heard = { isSame: () => true }

const byText = {
  isSame: (kept: unknown, now: unknown) => kept === now || JSON.stringify(kept) === JSON.stringify(now),
}

const items = {
  isSame: (kept: readonly unknown[], now: readonly unknown[]) =>
    kept.length === now.length && kept.every((item, i) => item === now[i]),
}

const setOf: Rule<ReadonlySet<string>> = {
  keep: set => new Set(set),
  isSame: (kept, now) => kept.size === now.size && [...kept].every(item => now.has(item)),
}

const kept = <T>(rule: Rule<T>, value: T): T => (rule.keep ? rule.keep(value) : value)

const mapOf = <T>(rule: Rule<T>): Rule<ReadonlyMap<string, T>> => ({
  keep: map => new Map([...map].map(([key, value]) => [key, kept(rule, value)])),
  isSame: (was, now) =>
    was.size === now.size &&
    [...was].every(([key, value]) => {
      const other = now.get(key)
      return other !== undefined && rule.isSame(value, other)
    }),
})

const fieldsOf = <T extends object>(rules: Rules<T>) => {
  const fields = Object.keys(rules) as (keyof T)[]
  return {
    keep: (value: T): T => {
      const copy = { ...value }
      for (const field of fields) copy[field] = kept(rules[field], value[field])
      return copy
    },
    isSame: (was: T, now: T): boolean => fields.every(field => rules[field].isSame(was[field], now[field])),
  }
}

const SESSION: Rules<RowSession> = {
  homeKey: replaced,
  terminal: replaced,
  machine: replaced,
  ended: replaced,
  held: heard,
  readable: heard,
  view: heard,
  pressed: heard,
  summary: replaced,
  summarized: replaced,
  askedAtResponse: replaced,
  pointDrafts: replaced,
  queue: fieldsOf<RowQueue>({ lines: replaced, outs: replaced }),
}

const INPUTS: Rules<RowInputs> = {
  scope: byText,
  tab: replaced,
  hasOwnRow: replaced,
  ownRow: replaced,
  hasRuns: replaced,
  projectsUse: replaced,
  listed: fieldsOf<Listed>({ summaries: items, degraded: byText, unread: items, terminals: byText }),
  /** Built from the summaries of `listed` alone. */
  tree: { isSame: () => true },
  same: replaced,
  rowless: items,
  sessions: mapOf(fieldsOf(SESSION)),
  settled: mapOf<readonly SettledRow[]>(replaced),
  broughtBack: replaced,
  followedKey: replaced,
  selectedKey: replaced,
  heldOwnRow: replaced,
  typing: replaced,
  collapsedRows: setOf,
  passing: replaced,
  optionsShown: setOf,
  expandedFolds: setOf,
  shownOrder: items,
  isOpening: replaced,
  pressErrors: mapOf<string>(replaced),
  localResults: mapOf<LocalResult>(replaced),
  resultsInUse: setOf,
  drafts: mapOf<string>(replaced),
  /** A press of Resume all reads what its sends change in place, so its rows are built again until it has gone. */
  resumeAll: { isSame: (was, now) => was.isIdle && now.isIdle },
  /** Only a cursor on no row reads these, and `rowsFor` compares them then. */
  lastRowIds: { isSame: () => true },
  lastProjects: byText,
  putAway: byText,
  /** `quietAt` moves with each move of the pointer, and only a project that goes then reads it. */
  listUse: {
    isSame: (was, now) =>
      was.holdsLeft === now.holdsLeft &&
      (now.holdsLeft ? was.quietAt === now.quietAt : (was.quietAt === null) === (now.quietAt === null)),
  },
  icons: byText,
  still: replaced,
  pressedRows: mapOf<PressedRow>(replaced),
  placing: replaced,
  firstReadsUntil: replaced,
}

const heldQueue = mapOf<RowSession>({
  isSame: (was, now) => was.homeKey === now.homeKey && SESSION.queue.isSame(was.queue, now.queue),
})

/**
 * `now` with the sessions `was` had, for a try after one Herdr cut off, so files that keep changing cannot make each try
 * start over. A press or an answer since then changes a queue, and takes the sessions as they are now.
 */
export function withSessionsOf(was: RowInputs, now: RowInputs): RowInputs {
  if (!INPUTS.scope.isSame(was.scope, now.scope) || !heldQueue.isSame(was.sessions, now.sessions)) return now
  const { listed, tree, sessions, settled } = was

  return { ...now, listed, tree, sessions, settled }
}

/** The rules every input is kept and compared by. An input or a session field with no rule fails the type check. */
export const ROW_INPUTS = fieldsOf(INPUTS)
