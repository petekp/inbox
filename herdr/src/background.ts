import { publishedSessionsFolder } from '../../core/remote/herdr'
import { isSessionChange } from './files'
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
  watchFolder(path: string): Promise<readonly string[]>
}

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
  let isLookChecking = false
  cx.timer.every(LOOK_TICK_MS, cx => {
    look.scroll?.watch(cx)
    if (isLookChecking) return
    cx.spawn(() =>
      look.checkLook().finally(() => {
        isLookChecking = false
      }),
    )
    isLookChecking = true
  })
}

/** The files changed in the sessions folder, or null when Herdr could not watch it or refused the call. */
async function changedFiles(app: App): Promise<readonly string[] | null> {
  try {
    return await app.watchFolder(publishedSessionsFolder(app.appHome()))
  } catch {
    return null
  }
}

/**
 * What starts the loop that reads the session again when its folder changes, unless the loop runs. The loop ends when
 * Herdr refuses one of its tasks, and the next start, each `REREAD_MS`, runs it again.
 */
function sessionWatch(look: Look, app: App): (cx: LookContext) => void {
  let isWatching = false

  return cx => {
    if (isWatching) return
    isWatching = true
    try {
      cx.spawn(async cx => {
        try {
          for (;;) {
            const changed = await changedFiles(app)
            if (changed === null) await cx.sleep(REREAD_MS)
            else if (!look.isPinned?.() && look.sessionId && isSessionChange(changed, app.appHome(), look.sessionId))
              look.load(look.sessionId, cx)
          }
        } finally {
          isWatching = false
        }
      })
    } catch {
      isWatching = false
    }
  }
}
