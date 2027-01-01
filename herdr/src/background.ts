import { publishedSessionsFolder } from '../../core/remote/herdr'
import { hasRowAgeTurned } from './ages'
import { isSessionChange } from './files'
import { readRunsUnseen, type RunsLook } from './opening-tab'
import { ReadGate, READ_LEASE_MS } from './reads'
import { AGE_TICK_MS, LOOK_TICK_MS, REMOTE_REREAD_MS, REREAD_MS } from './status-look'

/** The parts of the look's context that its work between draws and its view cache use. */
type LookContext = {
  spawn(body: (cx: LookContext) => unknown): unknown
  /** As `PaneContext` says. */
  startTask(body: (cx: LookContext) => Promise<void>, refused: (reason: string, later?: LookContext) => void): void
  sleep(ms?: number): Promise<void>
  timer: {
    every(ms: number, fn: (cx: LookContext) => void): unknown
    after(ms: number, fn: (cx: LookContext) => void): { cancel(): void }
  }
  notify(): void
  write_to_clipboard(text: string): void
}

type Look = RunsLook & {
  /** The page of the session on top. It has no entry on All. */
  page: {
    entry: { sessionId: string; machine: string | null } | null
    load(cx: LookContext, isCheck?: boolean): void
    viewCache: { prepare(cx: LookContext, isFresh?: boolean): void; turnAges(since: number, cx: LookContext): void }
  }
  /** What the last finished draw showed. */
  drawn: { runTimes: readonly number[] }
  checkLook(cx: LookContext): Promise<void>
  /** Looks for the person having gone to another tab. */
  checkTab(cx: LookContext): void
  scroll: { watch(cx: LookContext): void } | null
  collapses?: { retry(cx: LookContext): void }
  reducedMotion?: { check(cx: LookContext): void }
}

/** The Herdr app calls the work uses, which only `herdr/src/main.ts` imports. */
type App = {
  isChecking(): boolean
  appHome(): string
  /** Waits for a change in `path`. Herdr's promise has `cancel`, which stops the watch. */
  watchFolder(path: string): Promise<readonly string[]> & { cancel?(): void }
  /** Drops the copies of files from other machines that are too old or too many. */
  tidyFetched(): Promise<void>
}

/**
 * Whether `herdr-app check` is loading the mod. Herdr apps before `checking()` have no such export, and a mod that
 * names a missing export in an import fails to load, so this reads it from the module.
 */
export const checkingOf = (app: { checking?: () => boolean }) => (): boolean => app.checking?.() ?? false

/** How long the loop that watches the sessions folder waits for its watch before it renews its lease. */
export const WATCH_SLICE_MS = READ_LEASE_MS / 4
const TIDY_MS = 60 * 60_000
const WATCH = 'sessions folder watch'
const LOOK_CHECK = 'look check'

/**
 * Starts the look's work between draws: reading its session again when the folder changes, and each `REREAD_MS`
 * without a change, when it also draws the ages that turned over, also those of the
 * sessions a coordinator runs, and tries again the fold saves
 * Herdr refused; for a session on another machine, whose folder Herdr cannot watch, checking each `REMOTE_REREAD_MS`
 * whether its file changed, while the pane is on screen; drawing again each `AGE_TICK_MS` for ages; and checking each
 * `LOOK_TICK_MS` whether another tab has focus, whether its Status is shown and where the list's edges are, which a
 * drag of the scroll bar can move without a wheel. Each `TIDY_MS` it drops old copies of files from other machines.
 * `herdr-app check` loads the mod once and ends, so a check starts
 * none of them.
 */
export function startBackground(look: Look, app: App, cx: LookContext): void {
  if (app.isChecking()) return
  const watch = sessionWatch(look, app)
  watch(cx)
  look.reducedMotion?.check(cx)
  let agesAt = Date.now()
  cx.timer.every(REREAD_MS, cx => {
    watch(cx)
    look.collapses?.retry(cx)
    const since = agesAt
    agesAt = Date.now()
    if (hasRowAgeTurned(look.drawn.runTimes, since, agesAt)) cx.notify()
    const { page } = look
    if (page.entry === null) return
    page.viewCache.turnAges(since, cx)
    if (page.entry.machine === null) page.load(cx, true)
  })
  cx.timer.every(REMOTE_REREAD_MS, cx => {
    const machine = look.page.entry?.machine ?? null
    if (machine !== null && look.isOnScreen()) look.page.load(cx, true)
  })
  cx.timer.every(TIDY_MS, () => void app.tidyFetched().catch(() => undefined))
  cx.timer.every(AGE_TICK_MS, cx => {
    look.page.viewCache.prepare(cx, true)
    cx.notify()
  })
  const lookChecks = new ReadGate()
  cx.timer.every(LOOK_TICK_MS, cx => {
    look.checkTab(cx)
    look.reducedMotion?.check(cx)
    look.scroll?.watch(cx)
    const lease = lookChecks.ask(LOOK_CHECK, false, Date.now())
    if (lease === null) return
    try {
      cx.spawn(cx => look.checkLook(cx).finally(() => lookChecks.release(lease)))
    } catch {
      lookChecks.release(lease)
    }
  })
}

type Watch = ReturnType<typeof startWatch>

function startWatch(app: App) {
  const call = app.watchFolder(publishedSessionsFolder(app.appHome()))
  let changed: readonly string[] | null | undefined
  let waiting: (() => void) | null = null
  const finish = (files: readonly string[] | null) => {
    changed = files
    waiting?.()
  }
  // A quiet watch can span any number of lease renewals. Subscribe to the host promise only once.
  void call.then(finish, () => finish(null))

  return {
    cancel() {
      if (changed === undefined) call.cancel?.()
      finish(null)
    },
    next(timer: LookContext['timer']) {
      if (changed !== undefined) return Promise.resolve(changed)
      return new Promise<readonly string[] | null | undefined>(resolve => {
        const bound = timer.after(WATCH_SLICE_MS, () => {
          waiting = null
          resolve(undefined)
        })
        waiting = () => {
          waiting = null
          bound.cancel()
          resolve(changed)
        }
      })
    },
  }
}

/**
 * What starts the loop that reads the session again when its folder changes, unless the loop runs. The loop keeps one
 * watch until it answers, and asks for its answer each `WATCH_SLICE_MS`, which renews the loop's lease. A loop that Herdr
 * stopped stops renewing, loses its lease after `READ_LEASE_MS` and a new loop starts at the next `REREAD_MS`. A loop
 * also ends when Herdr refuses one of its tasks, and the next start runs it again. A loop that ends cancels its watch.
 */
function sessionWatch(look: Look, app: App): (cx: LookContext) => void {
  const loops = new ReadGate()
  let active: Watch | null = null

  return cx => {
    const lease = loops.ask(WATCH, false, Date.now())
    if (lease === null) return
    try {
      active?.cancel()
      active = null
      cx.spawn(async cx => {
        let watching: Watch | null = null
        try {
          while (loops.holds(lease)) {
            loops.renew(lease, Date.now())
            let changed: readonly string[] | null
            try {
              watching ??= startWatch(app)
              active = watching
              const files = await watching.next(cx.timer)
              if (!loops.holds(lease)) return
              if (files === undefined) continue
              changed = files
              active = watching = null
            } catch {
              if (active === watching) active = null
              watching?.cancel()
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
            readRunsUnseen(look, changed, app.appHome(), cx)
          }
        } finally {
          if (active === watching) active = null
          watching?.cancel()
          loops.release(lease)
        }
      })
    } catch {
      loops.release(lease)
    }
  }
}
