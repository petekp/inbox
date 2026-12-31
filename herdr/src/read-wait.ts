/** How long the pages stay at rest for the reads that start as the pane comes back into sight or comes to a page. */
export const LONGEST_READ_MS = 3_000

/** Whether `ms` have passed since `at`. A clock that was set back counts as past. */
export const isPast = (at: number, ms: number, now: number): boolean => Math.abs(now - at) >= ms
