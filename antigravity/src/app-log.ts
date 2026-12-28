import { join } from 'node:path'

import { plainBytesBefore } from '../../node-host/transcript-file'

const LOG_TAIL_BYTES = 4 * 1024 * 1024
const DAY_MS = 24 * 60 * 60_000
const STAMP = /\b[IWEF](\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})/
const STOP_LINE = new RegExp(`${STAMP.source}\\d*\\s.*\\] Cancel requested for cascade (\\S+)`)
const FIRST_STAMP_BYTES = 4096

export const appLogPath = (home: string) => join(home, 'Library', 'Logs', 'Antigravity', 'language_server.log')

/** The time of a line whose stamp has the month, the day and the local time, but no year. */
function timeOf([month = 1, day = 1, hour, minute, second, ms]: number[], now: number): number {
  const inYear = (year: number) => new Date(year, month - 1, day, hour, minute, second, ms).getTime()
  const year = new Date(now).getFullYear()
  const at = inYear(year)

  return at > now + DAY_MS ? inYear(year - 1) : at
}

/** When the person last stopped a turn of the conversation, or null. The app's log is the only record of every stop. */
function lastStopIn(log: Buffer, conversationId: string, now: number): number | null {
  const marker = Buffer.from(`] Cancel requested for cascade ${conversationId}`)
  let end = log.length
  while (end > 0) {
    const at = log.lastIndexOf(marker, end - 1)
    if (at < 0) break
    const start = log.lastIndexOf('\n', at) + 1
    const newline = log.indexOf('\n', at)
    const line = log.toString('utf8', start, newline < 0 ? end : newline)
    const stop = STOP_LINE.exec(line)
    if (stop?.[7] === conversationId) return timeOf(stop.slice(1, 7).map(Number), now)
    end = start
  }

  return null
}

/**
 * What the end of the app's log says about stops of the conversation. `since` is the time of the first line read. The app
 * starts a new log each time it opens, so a stop before `since` is not known. Null when the log cannot be read.
 */
type StopLog = { lastStopAt: number | null; since: number | null }

export async function readStopLog(home: string, conversationId: string, now: number): Promise<StopLog | null> {
  const tail = await plainBytesBefore(appLogPath(home), LOG_TAIL_BYTES).catch(() => null)
  if (tail === null) return null
  const first = STAMP.exec(tail.buf.toString('utf8', 0, FIRST_STAMP_BYTES))

  return {
    lastStopAt: lastStopIn(tail.buf, conversationId, now),
    since: first && timeOf(first.slice(1, 7).map(Number), now),
  }
}
