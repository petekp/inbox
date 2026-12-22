import type { Child } from '../../types'

const MIN = 60_000

/** A delegate under no subject that finished `minutesAgo` minutes ago, after an hour's work. */
export function finishedDelegate(now: number, id: string, name: string, minutesAgo: number, summary?: string): Child {
  const endedAt = now - minutesAgo * MIN
  const startedAt = endedAt - 60 * MIN

  return {
    id,
    ref: id,
    kind: 'delegate',
    name,
    subjectId: null,
    startedAt,
    endedAt,
    lastActivityAt: startedAt,
    delegateState: 'finished',
    summary,
  }
}
