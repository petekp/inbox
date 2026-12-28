import { paneContext, type PaneContext } from '../src/paint-context'

type RawContext = Pick<PaneContext, 'notify'> & {
  sleep(ms?: number): Promise<unknown>
  spawn(body: (cx: PaneContext) => Promise<void>): unknown
  timer: {
    after(ms: number, fn: (cx: PaneContext) => void): unknown
    every(ms: number, fn: (cx: PaneContext) => void): unknown
  }
}

export const ownContext = (raw: RawContext): PaneContext =>
  paneContext({ write_to_clipboard() {}, ...raw } as never, () => {})

export function replyContext(ticks: ((cx: PaneContext) => void)[] = []) {
  const pending: Promise<void>[] = []
  const cx: PaneContext = ownContext({
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      pending.push(fn(cx))
    },
    timer: { every: (_ms, fn) => (ticks.push(fn), { cancel() {} }), after: () => ({ cancel() {} }) },
  })
  const settle = async () => {
    while (pending.length) await Promise.all(pending.splice(0))
  }

  return { cx, settle }
}
