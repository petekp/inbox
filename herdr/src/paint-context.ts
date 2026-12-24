import type { AsyncContext, Context } from 'gpui-kit'

/**
 * `cx` for the pane's own events and tasks. Its `notify()` asks for a step as well as a draw, since a draw alone shows
 * the last page again (`PaneSteps`).
 */
export function steppingContext<C extends Context>(cx: C, onAsk: () => void): C {
  const stepping =
    <T>(run: (own: AsyncContext) => T) =>
    (own: AsyncContext): T =>
      run(steppingContext(own, onAsk))
  const { timer } = cx

  return Object.create(cx, {
    notify: {
      value: () => {
        onAsk()
        cx.notify()
      },
    },
    spawn: { value: (body: (own: AsyncContext) => Promise<unknown>) => cx.spawn(stepping(body)) },
    timer: {
      value: {
        after: (ms: number, run: (own: AsyncContext) => void) => timer.after(ms, stepping(run)),
        every: (ms: number, run: (own: AsyncContext) => void) => timer.every(ms, stepping(run)),
      },
    },
  })
}
