import { open } from 'node:fs/promises'

import { readTranscript } from './transcript'
import type { TranscriptStep } from './transcript'

/** The steps in the last `maxBytes` of agy's transcript, or null when it has none or cannot be read. Logs what it could not read. */
export async function readTranscriptSteps(
  path: string | null,
  maxBytes: number,
  log: (text: string) => void,
): Promise<TranscriptStep[] | null> {
  if (!path) return null
  try {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      const start = Math.max(0, size - maxBytes)
      const buffer = Buffer.alloc(size - start)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
      const read = readTranscript(buffer.subarray(0, bytesRead).toString('utf8'), { isTail: start > 0 })
      if (read.unreadable > 0) log(`agy transcript: ${read.unreadable} lines not read`)

      return read.steps
    } finally {
      await file.close()
    }
  } catch (err) {
    log(`agy transcript not read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}
