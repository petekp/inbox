import type { SessionKey } from '../../core/domain/session-tree'
import { publishedSessionsFolder } from '../../core/remote/herdr'
import type { ScopedView } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import { hasPageAgeTurned } from './ages'
import { isSessionChange } from './files'
import { ReadGate, READ_LEASE_MS, resultWithin } from './reads'
import { AGE_TICK_MS, LOOK_TICK_MS, REMOTE_REREAD_MS, REREAD_MS } from './status-look'

/** The parts of the look's context that its work between draws and its view cache use. */
type LookContext = {
  spawn(body: (cx: LookContext) => unknown): unknown
  sleep(ms?: number): Promise<void>
  timer: {
    every(ms: number, fn: (cx: LookContext) => void): unknown
    after(ms: number, fn: (cx: LookContext) => void): { cancel(): void }
  }
  notify(): void
  write_to_clipboard(text: string): void
}

/** What a Group tab showed: its rows, the session it belongs to, and whether its findings were unfolded. */
export type ShownGroup = { view: ScopedView; rootKey: SessionKey; areFindingsOpen: boolean }

type Look = {
  /** The page of the session on top. It has no entry on All. */
  page: {
    entry: { sessionId: string; machine: string | null } | null
    load(cx: LookContext, isCheck?: boolean): void
    viewCache: { prepare(cx: LookContext, isFresh?: boolean): void; turnAges(since: number, cx: LookContext): void }
  }
  /** The Group tab the last draw showed, or null. */
  shownGroup: ShownGroup | null
  scopes: {
    provider: { entryOf(key: SessionKey): { view: SessionView | null } | undefined }
  }
  /** Whether the look's pane is on screen, whether or not Herdr's window has focus. */
  isOnScreen(): boolean
  checkLook(): Promise<void>
  /** Looks for the person having gone to another tab. */
  checkTab(cx: LookContext): void
  scroll: { watch(cx: LookContext): void } | null
  collapses?: { retry(cx: LookContext): void }
  /** Checks whether to read again if the person asked for less motion. */
  checkMotion?(cx: LookContext): void
}

/** The Herdr app calls the work uses, which only `herdr/src/main.ts` imports. */
type App = {
  isChecking(): boolean
  appHome(): string
  /** Waits for a change in `path`. Herdr's promise has `cancel`, which stops the watch. */
  watchFolder(path: string): Promise<readonly string[]> & { cancel?(): void }
}

/**
 * Whether `herdr-app check` is loading the mod. Herdr apps before `checking()` have no such export, and a mod that
 * names a missing export in an import fails to load, so this reads it from the module.
 */
export const checkingOf = (app: { checking?: () => boolean }) => (): boolean => app.checking?.() ?? false

/** How long the loop that watches the sessions folder waits for its watch before it renews its lease. */
export const WATCH_SLICE_MS = READ_LEASE_MS / 4
const WATCH = 'sessions folder watch'
const LOOK_CHECK = 'look check'

/**
 * Starts the look's work between draws: reading its session again when the folder changes, and each `REREAD_MS`
 * without a change, when it also draws the ages that turned over, on a Group tab too, and tries again the fold saves
 * Herdr refused; for a session on another machine, whose folder Herdr cannot watch, checking each `REMOTE_REREAD_MS`
 * whether its file changed, while the pane is on screen; drawing again each `AGE_TICK_MS` for ages; and checking each
 * `LOOK_TICK_MS` whether another tab has focus, whether its Status is shown and where the list's edges are, which a
 * drag of the scroll bar can move without a wheel. `herdr-app check` loads the mod once and ends, so a check starts
 * none of them.
 */
export function startBackground(look: Look, app: App, cx: LookContext): void {
  if (app.isChecking()) return
  const watch = sessionWatch(look, app)
  watch(cx)
  look.checkMotion?.(cx)
  let agesAt = Date.now()
  cx.timer.every(REREAD_MS, cx => {
    watch(cx)
    look.collapses?.retry(cx)
    const since = agesAt
    agesAt = Date.now()
    if (isGroupAgeTurned(look, since, agesAt)) cx.notify()
    const { page } = look
    if (page.entry === null) return
    page.viewCache.turnAges(since, cx)
    if (page.entry.machine === null) page.load(cx, true)
  })
  cx.timer.every(REMOTE_REREAD_MS, cx => {
    const machine = look.page.entry?.machine ?? null
    if (machine !== null && look.isOnScreen()) look.page.load(cx, true)
  })
  cx.timer.every(AGE_TICK_MS, cx => {
    look.page.viewCache.prepare(cx, true)
    cx.notify()
  })
  const lookChecks = new ReadGate()
  cx.timer.every(LOOK_TICK_MS, cx => {
    look.checkTab(cx)
    look.checkMotion?.(cx)
    look.scroll?.watch(cx)
    const lease = lookChecks.ask(LOOK_CHECK, false, Date.now())
    if (lease === null) return
    try {
      cx.spawn(() => look.checkLook().finally(() => lookChecks.release(lease)))
    } catch {
      lookChecks.release(lease)
    }
  })
}

/**
 * Whether an age on the Group tab shown reads differently now than at `since`. The All page waits for `AGE_TICK_MS`,
 * since it draws the asks of every session and could otherwise draw at each check.
 */
function isGroupAgeTurned({ shownGroup, scopes }: Look, since: number, now: number): boolean {
  if (shownGroup === null) return false
  const { view, rootKey, areFindingsOpen } = shownGroup
  const rootSync = scopes.provider.entryOf(rootKey)?.view?.statusPage.sync ?? null

  return hasPageAgeTurned({ view, areFindingsOpen, rootSync }, since, now)
}

/** One call to Herdr's folder watch, and what it ends with: the changed files, or null when it failed. */
type Watch = { call: ReturnType<App['watchFolder']>; answer: Promise<{ files: readonly string[] | null }> }

function startWatch(app: App): Watch {
  const call = app.watchFolder(publishedSessionsFolder(app.appHome()))
  const answer = call.then(
    files => ({ files }),
    () => ({ files: null }),
  )
  return { call, answer }
}

/**
 * What starts the loop that reads the session again when its folder changes, unless the loop runs. The loop keeps one
 * watch until it answers, and asks for its answer each `WATCH_SLICE_MS`, which renews the loop's lease. A loop that Herdr
 * stopped stops renewing, loses its lease after `READ_LEASE_MS` and a new loop starts at the next `REREAD_MS`. A loop
 * also ends when Herdr refuses one of its tasks, and the next start runs it again. A loop that ends cancels its watch.
 */
function sessionWatch(look: Look, app: App): (cx: LookContext) => void {
  const loops = new ReadGate()

  return cx => {
    const lease = loops.ask(WATCH, false, Date.now())
    if (lease === null) return
    try {
      cx.spawn(async cx => {
        let watching: Watch | null = null
        try {
          while (loops.holds(lease)) {
            loops.renew(lease, Date.now())
            let changed: readonly string[] | null
            try {
              watching ??= startWatch(app)
              const answered = await resultWithin(watching.answer, WATCH_SLICE_MS, cx.timer)
              if (answered === null) continue
              changed = answered.value.files
              watching = null
            } catch {
              watching?.call.cancel?.()
              watching = null
              changed = null
            }
            if (!loops.holds(lease)) return
            if (changed === null) {
              await cx.sleep(REREAD_MS)
              continue
            }
            const { entry } = look.page
            const isShownChanged = entry !== null && isSessionChange(changed, app.appHome(), entry.sessionId)
            if (isShownChanged) look.page.load(cx, true)
          }
        } finally {
          watching?.call.cancel?.()
          loops.release(lease)
        }
      })
    } catch {
      loops.release(lease)
    }
  }
}
