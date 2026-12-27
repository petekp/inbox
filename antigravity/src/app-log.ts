import { join } from 'node:path'

import { plainBytesBefore } from '../../node-host/transcript-file'

const LOG_TAIL_BYTES = 4 * 1024 * 1024
const DAY_MS = 24 * 60 * 60_000
const STOP_LINE = /\b[IWEF](\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})\d*\s.*\] Cancel requested for cascade (\S+)/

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

export async function lastStopAt(home: string, conversationId: string, now: number): Promise<number | null> {
  const tail = await plainBytesBefore(appLogPath(home), LOG_TAIL_BYTES).catch(() => null)

  return tail && lastStopIn(tail.buf, conversationId, now)
}
