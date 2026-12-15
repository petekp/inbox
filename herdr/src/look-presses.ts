import type { ReadSession } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { UiCommand, UiEvent } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { buttonOf, pressSending } from './controller'
import type { PressQueue } from './press-queue'
import { runHere } from './run-here'
import type { HereIo } from './run-here'

type Read = Extract<ReadSession, { is: 'read' }>

type Timer = { cancel(): void }

/** The parts of the look's context that its presses use. */
type LookContext = {
  spawn(body: (cx: LookContext) => Promise<void>): unknown
  timer: { after(ms: number, fn: (cx: LookContext) => void): Timer }
  notify(): void
  write_to_clipboard(text: string): void
}

/** What the presses use of the look. */
type Look = {
  queue: PressQueue
  sessionId: string | null
  readSession: Read | null
  blocks: Block[]
  outTimer: Timer | null
  viewCache: { publishedAt(now: number): SessionView | null }
  apply(events: UiEvent[], cx: LookContext): void
  endPresses(cx: LookContext): boolean
  load(sessionId: string, cx: LookContext): void
}

/** The Herdr app calls the presses use, which only `herdr/src/main.ts` imports. */
type App = {
  appHome(): string
  machine: string | null
  hereIo(projectFolder: string | null, machine: string | null, cx: LookContext): HereIo
}

/**
 * Sends a press the controller made through the queue: the look runs its opens and copies, with the task's
 * clipboard, then writes the press file and wakes the host on the terminal the session file names. The press reads the
 * session as its host published it, since its host applies it to that.
 */
export function sendPress(
  look: Look,
  app: App,
  c: Extract<UiCommand, { kind: 'press' }>,
  from: Button | null,
  cx: LookContext,
): void {
  const at = { appHome: app.appHome(), machine: app.machine, sessionId: look.sessionId, read: look.readSession }
  const view = look.viewCache.publishedAt(Date.now())
  const { target, options } = pressSending(c, from ?? buttonOf(look.blocks, c.press), at, view)
  const sent = look.queue.send(target, c.press, options)
  if (sent.is === 'refused') return
  const queue = look.queue
  const projectFolder = target?.projectFolder ?? null
  try {
    cx.spawn(async cx => {
      await sent.finish(
        (effects, pending) => runHere(effects, pending, app.hereIo(projectFolder, app.machine, cx)),
        () => cx.notify(),
      )
      fadeLines(queue, cx)
      if (queue !== look.queue) return
      if (!look.endPresses(cx)) cx.notify()
      checkOutsAt(look, queue.nextCheckAt(), cx)
    })
  } catch (e) {
    sent.drop(String(e))
    if (!look.endPresses(cx)) cx.notify()
  }
}

/**
 * Ends the presses the read `read` answers: a row that changed, the host's last press, or one with no answer in
 * time. A row compares with the session as its host published it, without the presses the look draws applied.
 */
export async function settlePresses(look: Look, read: Read, cx: LookContext): Promise<void> {
  const queue = look.queue
  const view = look.viewCache.publishedAt(Date.now())
  if (view === null || !queue.isAwaiting()) return
  await queue.settle(view, read.lastPress, read.envelope.agent, cx.timer)
  if (queue !== look.queue) return
  if (!look.endPresses(cx)) cx.notify()
  checkOutsAt(look, queue.nextCheckAt(), cx)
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

/** Reads the session again at `at`, when a press still out next needs a read. */
function checkOutsAt(look: Look, at: number | null, cx: LookContext): void {
  look.outTimer?.cancel()
  const sessionId = look.sessionId
  look.outTimer =
    at === null || sessionId === null
      ? null
      : cx.timer.after(Math.max(0, at - Date.now()), cx => look.load(sessionId, cx))
}
