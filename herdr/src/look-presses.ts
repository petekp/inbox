import type { SessionKey } from '../../core/domain/session-tree'
import { pressRowId } from '../../core/view/pr-press'
import { drawnPreconditions } from '../../core/view/press-preconditions'
import type { SessionView } from '../../core/view/session-view'
import type { UiCommand, UiState } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { buttonOf, pressSending } from './controller'
import type { CachedSession } from './cached-session'
import type { HerdrProvider } from './herdr-provider'
import type { PressQueue } from './press-queue'
import { NEVER_STARTED, neverStartedLine } from './out'
import { PressStart } from './press-start'
import { runHere } from './run-here'
import type { HereIo } from './run-here'
import type { ScopeContext } from './scope-context'

type Timer = { cancel(): void }

export type LookContext = ScopeContext

/** A button the person pressed, and the view its page was drawn from. */
export type PressedButton = { button: Button; view: SessionView | null }

/** What the presses use of the page they were made on. */
type PressedPage = {
  entry: CachedSession | null
  readonly ui: Pick<UiState, 'listInput'>
  outTimer: Timer | null
  /** The next step of the lines `fadeLines` takes away. */
  fadeTimer: Timer | null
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
  scopes: { provider: Pick<HerdrProvider, 'send'>; saveTyped(key: SessionKey, cx: LookContext): Promise<void> }
  hereIo(projectFolder: string | null, machine: string | null, cx: LookContext): HereIo
  /** Tells the person why a press on row `blockId` was not applied, once its row is no longer shown. */
  refused(blockId: string, reason: string): void
}

type PressCommand = Extract<UiCommand, { kind: 'press' }>

/** A press's timer, and what tells the person how it ended when its page or its row is no longer shown. */
type TimedPress = { start: PressStart<LookContext>; tellIfAway(): void; tellEnd(cx: LookContext): void }

/**
 * Sets the timer that ends press `c` when it never went out. It comes before the controller of `page` takes the press,
 * since Herdr can stop this call anywhere, and the controller sends no press again while it is out.
 */
export function timePress(page: PressedPage, pane: PressPane, c: PressCommand, cx: LookContext): TimedPress | null {
  if (page.entry === null) return null
  const { queue } = page.entry
  const rowId = pressRowId(c.press)
  const does = buttonOf(pane.blocks, c.press)?.does
  const drawn = pane.viewDrawn(page) ?? page.entry.view
  const kind = does?.is === 'press' ? does.kind : null
  page.entry.keepAsked(c.press, kind, drawn?.drawnVersions.rows[rowId])
  let isMadeAgain = false
  const tellIfAway = () => {
    const reason = page.isCurrent() || isMadeAgain ? null : queue.refusalOf('session', c.pressId)
    if (reason !== null) pane.refused(rowId, reason === NEVER_STARTED ? neverStartedLine(c.press).text : reason)
  }
  const tellEnd = (later: LookContext) => {
    tellIfAway()
    if (page.isCurrent()) page.hearPresses(later)
    else later.notify()
  }
  const press = { queue, sender: 'session', uiPressId: c.pressId, press: c.press, kind } as const
  const start = new PressStart(press, cx, (later, end) => {
    isMadeAgain = end === 'made-again'
    if (end !== 'went-out') tellEnd(later)
    else if (page.isCurrent()) checkOuts(page, queue, later)
  })

  return { start, tellIfAway, tellEnd }
}

/**
 * Sends a press the controller of `page` made to that page's session. A read can land that no finished draw has shown,
 * so the host checks the press against the view on screen, not the read. The look runs its opens and copies, with the
 * task's clipboard, then writes the press file and wakes the host on the terminal the session file names.
 */
export function sendPress(
  page: PressedPage,
  pane: PressPane,
  c: PressCommand,
  timed: TimedPress | null,
  from: PressedButton | null,
  cx: LookContext,
): void {
  const { entry } = page
  if (entry === null || timed === null) return
  const { queue, machine, readable } = entry
  const { start, tellIfAway, tellEnd } = timed
  const options = pressSending(c, from?.button ?? buttonOf(pane.blocks, c.press), entry.view)
  const shown = from?.view ?? pane.viewDrawn(page)
  const whenShown = shown === null ? [] : drawnPreconditions(shown, c.press)
  const when = whenShown.length > 0 ? whenShown : c.when
  const sending = { ...options, onTaken: start.taken }
  const sent = pane.scopes.provider.send(entry, c.press, { holds: c.holds, when }, sending)
  if (sent.is === 'refused') return tellIfAway()
  const projectFolder = readable?.projectFolder ?? null
  const send = async (cx: LookContext) => {
    await pane.scopes.saveTyped(entry.sessionKey, cx)
    await sent.finish(
      (effects, pending, stillRunning) =>
        runHere(effects, pending, { ...pane.hereIo(projectFolder, machine, cx), stillRunning }),
      () => cx.notify(),
    )
    fadeLines(page, queue, cx)
    tellIfAway()
    if (!page.isCurrent()) return cx.notify()
    page.hearPresses(cx)
    checkOuts(page, queue, cx)
  }
  cx.startTask(send, (reason, later) => {
    sent.drop(reason)
    if (later !== undefined) tellEnd(later)
  })
}

/**
 * Draws each step of the tint of opens that ran with no host to tell, and takes each line away once its time ends. While
 * only a pointer that rests on the note keeps a line it sets no timer, so it runs again as the pointer or the page leaves.
 */
export function fadeLines(page: Pick<PressedPage, 'ui' | 'fadeTimer'>, queue: PressQueue, cx: LookContext): void {
  page.fadeTimer?.cancel()
  page.fadeTimer = null
  const endsAt = queue.fadesAt(page.ui.listInput)
  if (endsAt === null) return
  const at = Math.min(endsAt, queue.tintStepAt() ?? endsAt)
  page.fadeTimer = cx.timer.after(Math.max(0, at - Date.now()), cx => {
    queue.fade(page.ui.listInput)
    cx.notify()
    fadeLines(page, queue, cx)
  })
}

/** Reads the session of `page` again when a press still out in its `queue` next needs a read. */
export function checkOuts(page: Pick<PressedPage, 'outTimer' | 'load'>, queue: PressQueue, cx: LookContext): void {
  page.outTimer?.cancel()
  const at = queue.nextCheckAt()
  page.outTimer = at === null ? null : cx.timer.after(Math.max(0, at - Date.now()), cx => page.load(cx))
}
