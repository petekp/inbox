import { pressRowId } from '../../core/view/pr-press'
import { drawnPreconditions } from '../../core/view/press-preconditions'
import type { SessionView } from '../../core/view/session-view'
import type { UiCommand } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { buttonOf, pressSending } from './controller'
import type { CachedSession } from './cached-session'
import type { HerdrProvider } from './herdr-provider'
import type { PressQueue } from './press-queue'
import { runHere } from './run-here'
import type { HereIo } from './run-here'

type Timer = { cancel(): void }

/** The parts of the look's context that a session page and its presses use. */
export type LookContext = {
  spawn(body: (cx: LookContext) => Promise<void>): unknown
  timer: { after(ms: number, fn: (cx: LookContext) => void): Timer }
  notify(): void
  write_to_clipboard(text: string): void
}

/** What the presses use of the page they were made on. */
type PressedPage = {
  entry: CachedSession | null
  outTimer: Timer | null
  isCurrent(): boolean
  /** Gives the controller how its presses ended, and draws. */
  hearPresses(cx: LookContext): void
  load(cx: LookContext): void
}

/** What the presses use of the pane: what it drew last, and how it sends a press and runs an open or a copy. */
export interface PressPane {
  readonly blocks: Block[]
  /** The view of `page` on screen, or null when the pane shows another page. */
  viewDrawn(page: PressedPage): SessionView | null
  scopes: { provider: Pick<HerdrProvider, 'send'> }
  hereIo(projectFolder: string | null, machine: string | null, cx: LookContext): HereIo
  /** Tells the person why a press on row `blockId` was not applied, once its row is no longer shown. */
  refused(blockId: string, reason: string): void
}

/**
 * Sends a press the controller of `page` made to that page's session. A read can land that no finished draw has shown,
 * so the host checks the press against the view on screen, not the read. The look runs its opens and copies, with the
 * task's clipboard, then writes the press file and wakes the host on the terminal the session file names.
 */
export function sendPress(
  page: PressedPage,
  pane: PressPane,
  c: Extract<UiCommand, { kind: 'press' }>,
  from: Button | null,
  cx: LookContext,
): void {
  const { entry } = page
  if (entry === null) return
  const options = pressSending(c, from ?? buttonOf(pane.blocks, c.press), entry.view)
  const shown = pane.viewDrawn(page)
  const whenShown = shown === null ? [] : drawnPreconditions(shown, c.press)
  const when = whenShown.length > 0 ? whenShown : c.when
  const sent = pane.scopes.provider.send(entry, c.press, { holds: c.holds, when }, options)
  const { queue, machine, readable } = entry
  const tellIfAway = () => {
    const reason = page.isCurrent() ? null : queue.refusalOf('session', c.pressId)
    if (reason !== null) pane.refused(pressRowId(c.press), reason)
  }
  if (sent.is === 'refused') return tellIfAway()
  const projectFolder = readable?.projectFolder ?? null
  try {
    cx.spawn(async cx => {
      await sent.finish(
        (effects, pending) => runHere(effects, pending, pane.hereIo(projectFolder, machine, cx)),
        () => cx.notify(),
      )
      fadeLines(queue, cx)
      tellIfAway()
      if (!page.isCurrent()) return cx.notify()
      page.hearPresses(cx)
      checkOuts(page, queue, cx)
    })
  } catch (e) {
    sent.drop(String(e))
  }
}

/** Takes away each line of opens that ran with no host to tell once its time ends, until none is left, and draws. */
function fadeLines(queue: PressQueue, cx: LookContext): void {
  const at = queue.fadesAt()
  if (at === null) return
  cx.timer.after(Math.max(0, at - Date.now()), cx => {
    queue.fade()
    cx.notify()
    fadeLines(queue, cx)
  })
}

/** Reads the session of `page` again when a press still out in its `queue` next needs a read. */
export function checkOuts(page: Pick<PressedPage, 'outTimer' | 'load'>, queue: PressQueue, cx: LookContext): void {
  page.outTimer?.cancel()
  const at = queue.nextCheckAt()
  page.outTimer = at === null ? null : cx.timer.after(Math.max(0, at - Date.now()), cx => page.load(cx))
}
