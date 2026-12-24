import { expect } from 'bun:test'

export const RUNNING_CLOCK = {
  sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  timer: {
    after: (ms: number, fn: () => void) => {
      const timer = setTimeout(fn, ms)
      return { cancel: () => clearTimeout(timer) }
    },
  },
}

/** Ends the work that calls it as Herdr does: later calls run, and nothing after it in the work counts. */
export function cutOff(): never {
  void expect(new Promise(resolve => setTimeout(resolve, 10))).resolves.toBeUndefined()
  throw new Error('interrupted')
}
