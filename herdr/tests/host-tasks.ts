const HOST_TASK_LIMIT = 1024

export const NO_WAIT = { sleep: async () => undefined, timer: { after: () => ({ cancel() {} }) } }

export const hostCall = { isRunning: false, stopped: 0, count: 0 }

function noteStop(error: unknown): void {
  if (!(error instanceof Error) || error.message !== 'interrupted') throw error
  hostCall.stopped += 1
}

function inOneCall(run: () => void): void {
  hostCall.isRunning = true
  hostCall.count += 1
  try {
    run()
  } catch (error) {
    noteStop(error)
  } finally {
    hostCall.isRunning = false
  }
}

type Due = { at: number; ms: number; fire: () => void; isCancelled: boolean }

export class HostTasks {
  outstanding = 0
  now = 0
  roundsPerDraw = Infinity
  private due: Due[] = []
  private waiting: Due[] = []

  constructor(private readonly isClockStopped = true) {}

  private take(kind: string): () => void {
    if (this.outstanding >= HOST_TASK_LIMIT)
      throw new Error(`${kind} exceeded the per-runtime outstanding host task limit of ${HOST_TASK_LIMIT}`)
    this.outstanding += 1
    let isOut = true
    return () => {
      if (!isOut) return
      isOut = false
      this.outstanding -= 1
    }
  }

  private schedule(ms: number, fire: () => void): Due {
    const due: Due = {
      at: this.now + ms,
      ms,
      fire: () => ((due.isCancelled = true), inOneCall(fire)),
      isCancelled: false,
    }
    if (!this.isClockStopped || ms === 0) this.due.push(due)
    else this.waiting.push(due)
    if (ms === 0) setTimeout(() => due.isCancelled || due.fire(), 0)
    return due
  }

  runWaiting(longestMs: number): void {
    const next = this.waiting.filter(d => !d.isCancelled && d.ms <= longestMs)
    this.waiting = this.waiting.filter(d => !d.isCancelled && d.ms > longestMs)
    for (const due of next) if (!due.isCancelled) due.fire()
  }

  runNext(): void {
    for (let round = 0; round < this.roundsPerDraw; round += 1) {
      const next = this.due.filter(d => !d.isCancelled && d.ms === 0)
      this.due = this.due.filter(d => !d.isCancelled && d.ms !== 0)
      if (next.length === 0) return
      for (const due of next) if (!due.isCancelled) due.fire()
    }
  }

  call<T>(run: () => Promise<T>): Promise<T> {
    const end = this.take("a HostModule's async function")
    return run().finally(end)
  }

  spawn<C>(cx: C, body: (cx: C) => unknown) {
    const end = this.take('cx.spawn(fn)')
    let isDone = false
    const ended = () => {
      isDone = true
      end()
    }
    void (async () => body(cx))().catch(noteStop).finally(ended)
    return { cancel: end, is_done: () => isDone }
  }

  sleep(ms = 0): Promise<void> {
    const end = this.take('cx.sleep(ms)')
    if (this.isClockStopped) return Promise.resolve().then(end)
    return new Promise(resolve => this.schedule(ms, () => (end(), resolve())))
  }

  after<C>(cx: C, ms: number, fn: (cx: C) => void) {
    const end = this.take('cx.timer.after(ms, fn)')
    let isDone = false
    const due = this.schedule(ms, () => {
      isDone = true
      end()
      fn(cx)
    })
    return {
      cancel: () => {
        due.isCancelled = true
        end()
      },
      is_done: () => isDone,
    }
  }

  every<C>(cx: C, ms: number, fn: (cx: C) => void) {
    const end = this.take('cx.timer.every(ms, fn)')
    let isOver = false
    const next = (): Due =>
      this.schedule(ms, () => {
        if (!isOver) due = next()
        fn(cx)
      })
    let due = next()
    return {
      cancel: () => {
        isOver = true
        due.isCancelled = true
        end()
      },
      is_done: () => isOver,
    }
  }

  clock() {
    return {
      sleep: (ms: number) => this.sleep(ms),
      timer: { after: (ms: number, fn: () => void) => this.after(null, ms, fn) },
    }
  }

  async advance(ms: number): Promise<void> {
    const until = this.now + ms
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 0))
      const next = this.due.filter(d => !d.isCancelled && d.at <= until).sort((a, b) => a.at - b.at)[0]
      if (next === undefined) break
      this.due = this.due.filter(d => d !== next)
      this.now = Math.max(this.now, next.at)
      next.fire()
    }
    this.now = Math.max(this.now, until)
  }
}
