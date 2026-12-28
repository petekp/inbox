import { pendingResult } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { runHere, type HereEffect, type HereIo } from './run-here'

/** What the task that runs the opens may do: draw again, and wait. */
type RunContext = { notify(): void; sleep(ms: number): Promise<unknown> }

/** Whether the opens and copies of the button with action id `action` still run, as `result` of its row says. */
export const isRunningHere = (result: LocalResult | undefined, action: string): boolean =>
  result?.state === 'pending' && result.action === action

/**
 * Runs a press's opens and copies on this computer, without sending the press to its host. `results` holds how they
 * went under `key`, from "Opening x…" to "✓ Opened x" or why one could not run, and the row draws it until
 * `SETTLED_MS` after. `action` is the button's action id, whose press starts nothing while its last one runs. `start`
 * starts the task that runs them, and gives false when Herdr refused to start it.
 */
export function openHere<C extends RunContext>(
  results: Map<string, LocalResult>,
  key: string,
  action: string,
  opens: HereEffect[],
  ioOf: (cx: C) => HereIo,
  start: (body: (cx: C) => Promise<void>) => boolean,
): boolean {
  if (isRunningHere(results.get(key), action)) return false
  const pending = { ...pendingResult(opens, Date.now()), action }
  const isStarted = start(async runCx => {
    const result = await runHere(opens, pending, ioOf(runCx)).catch((e: unknown): LocalResult => ({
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
