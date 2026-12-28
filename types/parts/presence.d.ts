export {}

/** `turn` is the session's `turnsStarted` during the turn. `at` is when the host last saw it active, saved at most once a minute. */
export type ActiveTurn = {
  turn: number
  /**
   * The process that runs the turn, or null when the host does not know it. `machine` names the machine or container
   * whose process ids `pid` is one of. An earlier build saved none.
   */
  runner: { pid: number; startedAt: number | null; machine?: string } | null
  /** The host's own id for the turn, as Codex gives one. */
  id?: string
  at: number
  /** The host found that the turn's process ended and the turn did not. */
  isLost?: true
}

/** `turn` is the session's `turnsStarted` during the turn, and `at` its `lastReplyAt`. */
export type TurnEnd = { turn: number; at: number; how: 'finished' | 'failed' | 'cancelled' }

/**
 * Where the goal's steps stood at a time, by milestone id. `goalSetAt` says which goal. `steps` is null with no goal,
 * while the goal waits for its steps, and when an earlier build saved the time.
 */
export type LastHere = {
  at: number
  goalSetAt: number | null
  steps: Record<string, 'open' | 'done' | 'dropped'> | null
}

/** Where the steps stood as the person left, and in `read` as they had read what changed. `read` is null until then. */
export type Absence = LastHere & { read: LastHere | null }
