import { publishedSessionsFolder } from '../../core/remote/herdr'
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
}

type Look = {
  sessionId: string | null
  place: { machine: string | null }
  isPinned?: () => boolean
  load(sessionId: string, cx: LookContext, isCheck?: boolean): void
  /** Whether the look's pane is on screen, whether or not Herdr's window has focus. */
  isOnScreen(): boolean
  viewCache: { prepare(cx: LookContext, isFresh?: boolean): void }
  checkLook(): Promise<void>
  scroll: { watch(cx: LookContext): void } | null
  collapses?: { retry(cx: LookContext): void }
}

/** The Herdr app calls the work uses, which only `herdr/src/main.ts` imports. */
type App = {
  isChecking(): boolean
  appHome(): string
  /** Waits for a change in `path`. Herdr's promise has `cancel`, which stops the watch. */
  watchFolder(path: string): Promise<readonly string[]> & { cancel?(): void }
}

/**
 * How long the loop that watches the sessions folder waits for one change before it asks again. The loop shows it runs
 * each time it asks, so a loop that Herdr stopped is found after `READ_LEASE_MS`.
 */
const WATCH_SLICE_MS = READ_LEASE_MS / 4
const WATCH = 'sessions folder watch'
const LOOK_CHECK = 'look check'

/**
 * Starts the look's work between draws: reading its session again when the folder changes, and each `REREAD_MS`
 * without a change, when it also tries again the fold saves Herdr refused; for a session on another machine, whose folder Herdr cannot watch, checking each
 * `REMOTE_REREAD_MS` whether its file changed, while the pane is on screen; drawing again each `AGE_TICK_MS` for
 * ages; and checking each `LOOK_TICK_MS` whether its Status is shown and where the list's edges are, which a drag of
 * the scroll bar can move without a wheel. `herdr-app check` loads the mod once and ends, so a check starts none of
 * them.
 */
export function startBackground(look: Look, app: App, cx: LookContext): void {
  if (app.isChecking()) return
  const watch = sessionWatch(look, app)
  watch(cx)
  cx.timer.every(REREAD_MS, cx => {
    watch(cx)
    look.collapses?.retry(cx)
    if (!look.isPinned?.() && look.sessionId && look.place.machine === null) look.load(look.sessionId, cx)
  })
  cx.timer.every(REMOTE_REREAD_MS, cx => {
    const sessionId = look.sessionId
    if (!look.isPinned?.() && sessionId !== null && look.place.machine !== null && look.isOnScreen())
      look.load(sessionId, cx, true)
  })
  cx.timer.every(AGE_TICK_MS, cx => {
    look.viewCache.prepare(cx, true)
    cx.notify()
  })
  const lookChecks = new ReadGate()
  cx.timer.every(LOOK_TICK_MS, cx => {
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
 * The files changed in the sessions folder within `WATCH_SLICE_MS`, an empty list when none changed, or null when
 * Herdr could not watch it or refused the call.
 */
async function changedFiles(app: App, cx: LookContext): Promise<readonly string[] | null> {
  try {
    const watching = app.watchFolder(publishedSessionsFolder(app.appHome()))
    const answer = watching.then(
      files => ({ files }),
      () => ({ files: null }),
    )
    const changed = await resultWithin(answer, WATCH_SLICE_MS, cx.timer)
    if (changed === null) watching.cancel?.()
    return changed === null ? [] : changed.value.files
  } catch {
    return null
  }
}

/**
 * What starts the loop that reads the session again when its folder changes, unless the loop runs. A loop that Herdr
 * stopped stops asking, loses its lease after `READ_LEASE_MS` and a new loop starts at the next `REREAD_MS`. A loop
 * also ends when Herdr refuses one of its tasks, and the next start runs it again.
 */
function sessionWatch(look: Look, app: App): (cx: LookContext) => void {
  const loops = new ReadGate()

  return cx => {
    const lease = loops.ask(WATCH, false, Date.now())
    if (lease === null) return
    try {
      cx.spawn(async cx => {
        try {
          while (loops.holds(lease)) {
            loops.renew(lease, Date.now())
            const changed = await changedFiles(app, cx)
            if (!loops.holds(lease)) return
            if (changed === null) await cx.sleep(REREAD_MS)
            else if (!look.isPinned?.() && look.sessionId && isSessionChange(changed, app.appHome(), look.sessionId))
              look.load(look.sessionId, cx)
          }
        } finally {
          loops.release(lease)
        }
      })
    } catch {
      loops.release(lease)
    }
  }
}
