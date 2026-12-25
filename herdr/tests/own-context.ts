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
