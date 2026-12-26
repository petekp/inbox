import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { PRESS_POLL_MS } from '../core/remote/herdr-app'
import { hasLateChanged, isNotTakingPresses, pressReads } from '../core/remote/press-reads'
import { atomicWritePrivateFile } from './atomic-write'
import { unrefEvery } from './press-files'

/**
 * Where a host's server saves when it last read the Herdr press folders for `terminal`. The host's hooks run in other
 * processes and publish the session too, so they read the time from here.
 */
const pressReadsPath = (dir: string, terminal: string) =>
  join(dir, 'press-reads', `${encodeURIComponent(terminal)}.json`)

/** When the server last read the press folders for `terminal`, or undefined when none saved it. */
export async function savedPressReadAt(dir: string, terminal: string): Promise<number | undefined> {
  const text = await readFile(pressReadsPath(dir, terminal), 'utf8').catch(() => null)
  try {
    const at = (JSON.parse(text ?? 'null') as { at?: unknown } | null)?.at
    return typeof at === 'number' ? at : undefined
  } catch {
    return undefined
  }
}

/** Saves `at` as when the press folders for `terminal` were last read. */
export const savePressReadAt = (dir: string, terminal: string, at: number): Promise<void> =>
  atomicWritePrivateFile(pressReadsPath(dir, terminal), JSON.stringify({ at }))

/**
 * Keeps the time the server last read its press folders in `terminal`'s file, from `now`, the time it started
 * following. It calls `republish` when the time it replaced was late, as one a server that crashed leaves. Each
 * `PRESS_POLL_MS` it takes a later time a session's start saved there, and calls `republish` when the reads went late
 * or came back, so the look learns of it while nothing else is published. Gives what to call after each read, and how
 * to stop.
 */
export function savedPressReads(
  dir: string,
  terminal: string,
  republish: () => void,
  log: (text: string) => void,
  now = Date.now,
): { read: () => void; stop: () => void } {
  const reads = pressReads(now())
  let stopped = false
  let savedAt = -Infinity
  let saving = Promise.resolve()
  const save = () => {
    const at = reads.at
    if (stopped || at <= savedAt) return
    savedAt = at
    saving = saving
      .then(async () => {
        if (!stopped && savedAt === at) await savePressReadAt(dir, terminal, at)
      })
      .catch((err: unknown) => {
        if (savedAt === at) savedAt = -Infinity
        log(`Press read time not saved: ${err instanceof Error ? err.message : String(err)}`)
      })
  }
  void savedPressReadAt(dir, terminal).then(at => {
    if (stopped) return
    if (at !== undefined && at > reads.at) reads.at = savedAt = at
    save()
    if (at !== undefined && isNotTakingPresses(at, reads.at)) republish()
  })
  const stop = unrefEvery(PRESS_POLL_MS, () => {
    void savedPressReadAt(dir, terminal).then(at => {
      if (stopped) return
      if (at !== undefined && at > reads.at) reads.at = savedAt = at
      if (hasLateChanged(reads, now())) republish()
    })
  })

  return {
    read: () => {
      reads.at = now()
      if (reads.at - savedAt >= PRESS_POLL_MS / 2) save()
    },
    stop: () => {
      stopped = true
      stop()
    },
  }
}
