/** Seconds from ps's `etime`, a process's age, which reads `[[dd-]hh:]mm:ss`. Null for any other text. */
export function etimeSeconds(etime: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim())
  if (!m) return null
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = m

  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)
}
