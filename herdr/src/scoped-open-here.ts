import { pendingResult } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { runHere, type HereEffect, type HereIo } from './run-here'

/** What the task that runs the opens may do: draw again, and wait. */
type RunContext = { notify(): void; sleep(ms: number): Promise<unknown> }

/**
 * Runs a press's opens and copies on this computer, without sending the press to its host. `results` holds how they
 * went under `key`, from "Opening x…" to "✓ Opened x" or why one could not run, and the row draws it until
 * `SETTLED_MS` after. `start` starts the task that runs them, and gives false when Herdr refused to start it.
 */
export function openHere(
  results: Map<string, LocalResult>,
  key: string,
  opens: HereEffect[],
  io: HereIo,
  start: (body: (cx: RunContext) => Promise<void>) => boolean,
): boolean {
  const pending = pendingResult(opens, Date.now())
  const isStarted = start(async runCx => {
    const result = await runHere(opens, pending, io).catch((e: unknown): LocalResult => ({
      ...pending,
      state: 'failed',
      parts: pending.parts.slice(0, 1).map(p => ({ ...p, error: String(e) })),
    }))
    if (results.get(key) !== pending) return
    results.set(key, result)
    runCx.notify()
    try {
      await runCx.sleep(SETTLED_MS)
    } catch {
      return
    }
    runCx.notify()
  })
  if (isStarted) results.set(key, pending)
  return isStarted
}
