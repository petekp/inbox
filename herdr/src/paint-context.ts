import type { Context } from 'gpui-kit'

type Task = ReturnType<Context['spawn']>
type Run = (cx: PaneContext) => void

/**
 * `cx` for the pane's own events and tasks. Its `notify()` asks for a step as well as a draw, since a draw alone shows
 * the last page again (`PaneSteps`). Herdr's own `cx` has no `startTask`, so a call that passes it on fails the types.
 */
export type PaneContext = Omit<Context, 'spawn' | 'timer'> & {
  spawn(body: (cx: PaneContext) => unknown): Task
  readonly timer: { after(ms: number, run: Run): Task; every(ms: number, run: Run): Task }
  /**
   * Starts the task of a press. `refused` hears why when Herdr would not start it: within this call, or with `later`
   * when the press was on a row, whose tasks the pane starts afterwards.
   */
  startTask(body: (cx: PaneContext) => Promise<void>, refused: (reason: string, later?: PaneContext) => void): void
}

/** `ask` runs at each `notify()` of this context, and `askLater` at those of what it starts. */
export function paneContext(cx: Context | PaneContext, ask: () => void, askLater = ask): PaneContext {
  const later =
    <T>(run: (own: PaneContext) => T) =>
    (own: Context | PaneContext): T =>
      run(paneContext(own, askLater))
  const { timer } = cx
  const spawn: PaneContext['spawn'] = body => cx.spawn(later(body))
  const startTask: PaneContext['startTask'] = (body, refused) => {
    try {
      spawn(body)
    } catch (e) {
      refused(String(e))
    }
  }

  return Object.create(cx, {
    notify: {
      value: () => {
        ask()
        cx.notify()
      },
    },
    spawn: { value: spawn },
    startTask: { value: startTask },
    timer: {
      value: {
        after: (ms: number, run: Run) => timer.after(ms, later(run)),
        every: (ms: number, run: Run) => timer.every(ms, later(run)),
      },
    },
  })
}

/** Has the pane run `start`: soon, or with `isAgain` at the pane's next call for such starts. */
type Hand = (start: Run, isAgain?: boolean) => void

/** A task or timer the pane has yet to start for a row. One Herdr refuses to start waits for the next try. */
function handedTask(hand: Hand, start: (own: PaneContext) => Task): Task {
  let task: Task | null = null
  let isCancelled = false
  const tryStart: Run = own => {
    if (isCancelled) return
    try {
      task = start(own)
    } catch {
      hand(tryStart, true)
    }
  }
  hand(tryStart)

  return {
    cancel: () => {
      isCancelled = true
      task?.cancel()
    },
    is_done: () => task?.is_done() ?? false,
  }
}

/**
 * `cx` for an event on a row. Herdr ends the tasks and timers of a row's event once the row goes, and lets no other view
 * own them, so `hand` gives each of them to the pane.
 */
export function rowContext(cx: Context, ask: () => void, hand: Hand): PaneContext {
  const spawn: PaneContext['spawn'] = body => handedTask(hand, own => own.spawn(body))
  const startTask: PaneContext['startTask'] = (body, refused) =>
    hand(own => own.startTask(body, reason => refused(reason, own)))

  return Object.create(cx, {
    notify: { value: ask },
    spawn: { value: spawn },
    startTask: { value: startTask },
    timer: {
      value: {
        after: (ms: number, run: Run) => {
          const at = Date.now() + ms
          return handedTask(hand, own => own.timer.after(Math.max(0, at - Date.now()), run))
        },
        every: (ms: number, run: Run) => handedTask(hand, own => own.timer.every(ms, run)),
      },
    },
  })
}
