import { plainBytesBefore, transcriptText } from '../../node-host/transcript-file'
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
    const window = await plainBytesBefore(path, maxBytes)
    const read = readTranscript(transcriptText(window) ?? '')
    if (read.unreadable > 0) log(`agy transcript: ${read.unreadable} lines not read`)

    return read.steps
  } catch (err) {
    log(`agy transcript not read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}
