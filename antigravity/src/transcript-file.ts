import { plainBytesBefore, transcriptText } from '../../node-host/transcript-file'
import { isTranscriptTurnEnded, readTranscript } from './transcript'
import type { TranscriptStep } from './transcript'

const LAST_STEP_BYTES = 8 * 1024
const TRANSCRIPT_TAIL_BYTES = 256 * 1024

async function readWindow(path: string, bytes: number, log: (text: string) => void) {
  try {
    return transcriptText(await plainBytesBefore(path, bytes)) ?? ''
  } catch (err) {
    log(`agy transcript not read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** The steps in the last `maxBytes` of agy's transcript, or null when it has none or cannot be read. Logs what it could not read. */
export async function readTranscriptSteps(
  path: string | null,
  maxBytes: number,
  log: (text: string) => void,
): Promise<TranscriptStep[] | null> {
  if (!path) return null
  const text = await readWindow(path, maxBytes, log)
  if (text === null) return null
  const read = readTranscript(text)
  if (read.unreadable > 0) log(`agy transcript: ${read.unreadable} lines not read`)

  return read.steps
}

export async function didTranscriptTurnEnd(path: string, minStep: number, log: (text: string) => void) {
  const tail = await readWindow(path, LAST_STEP_BYTES, log)
  if (tail === null) return false
  const lastLine = tail.lastIndexOf('\n', tail.trimEnd().length - 1) + 1
  const latest = readTranscript(tail.slice(lastLine)).steps
  const last = latest[0]
  if (last && last.index >= minStep) return isTranscriptTurnEnded(latest, minStep)

  const steps = await readTranscriptSteps(path, TRANSCRIPT_TAIL_BYTES, log)
  return steps !== null && isTranscriptTurnEnded(steps, minStep)
}
