/** A dialog agy has open, from its terminal status. `other` is a blocked kind this build does not know. */
type AgyDialog = { kind: 'permission' | 'question' | 'auth' | 'other'; text: string }

/**
 * What agy's terminal status says. `turn` is `unknown` while a dialog is open, since agy shows one both inside a turn
 * and at launch, and when the terminal runs something other than agy.
 */
type TerminalReading = { turn: 'running' | 'ended' | 'unknown'; dialog: AgyDialog | null }

/** One `hc get --json` of the session's terminal: what it read, and when Herdr last saw the status change. */
export type TerminalStatus = { reading: TerminalReading; changedAt: number | null }

const UNKNOWN: TerminalReading = { turn: 'unknown', dialog: null }

/**
 * At launch agy reports a sign-in dialog for about half a second while it signs in with its saved token, then idle.
 * A sign-in dialog counts once it has lasted this long.
 */
export const SIGN_IN_SETTLE_MS = 3000

const DIALOG_KINDS = ['permission', 'question', 'auth'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Reads the status Herdr keeps from agy's OSC 7501 reports. `working` runs a turn, and its `msg` is only a title.
 * `done` follows a finished turn and stays until the next input. `idle` follows Esc, a denied permission, launch and
 * /clear. `error` follows a failed turn.
 */
export function readTerminalStatus(status: unknown): TerminalReading {
  if (!isRecord(status) || status.app !== 'antigravity') return UNKNOWN
  switch (status.state) {
    case 'working':
      return { turn: 'running', dialog: null }
    case 'done':
    case 'idle':
    case 'error':
      return { turn: 'ended', dialog: null }
    case 'blocked': {
      const kind = DIALOG_KINDS.find(k => k === status.kind) ?? 'other'
      return { turn: 'unknown', dialog: { kind, text: typeof status.msg === 'string' ? status.msg : '' } }
    }
    default:
      return UNKNOWN
  }
}

/** Reads what `hc get <terminal> --json` printed. */
export function readHcGet(stdout: string): TerminalStatus {
  try {
    const got: unknown = JSON.parse(stdout)
    if (!isRecord(got)) return { reading: UNKNOWN, changedAt: null }
    const changedAt = typeof got.status_ms === 'number' ? got.status_ms : null

    return { reading: readTerminalStatus(got.status), changedAt }
  } catch {
    return { reading: UNKNOWN, changedAt: null }
  }
}

/**
 * Reads one line of `hc events --json` for the terminal `own`: a status change, or null for any other line, such as
 * the first line's snapshot of every terminal or another terminal's change.
 */
export function readStatusEvent(line: string, own: string): TerminalStatus | null {
  try {
    const m: unknown = JSON.parse(line)
    const params = isRecord(m) && m.method === 'event' && isRecord(m.params) ? m.params : null
    const isOwnStatus = params !== null && params.type === 'status' && params.terminal === own
    if (!isOwnStatus || !isRecord(params.data)) return null
    const changedAt = typeof params.data.status_ms === 'number' ? params.data.status_ms : null

    return { reading: readTerminalStatus(params.data.status), changedAt }
  } catch {
    return null
  }
}

/** The dialog to show the person now: a sign-in dialog only once it has lasted `SIGN_IN_SETTLE_MS`. */
export function shownDialog(status: TerminalStatus, now: number): AgyDialog | null {
  const { dialog } = status.reading
  if (dialog?.kind !== 'auth') return dialog
  const hasSettled = status.changedAt !== null && now - status.changedAt >= SIGN_IN_SETTLE_MS

  return hasSettled ? dialog : null
}

/**
 * Whether the terminal shows that a turn the hooks left running has ended. Esc and a denied permission end a turn with
 * no Stop hook, and only the terminal status shows it. A status that changed before the turn started belongs to an
 * earlier turn, so it never ends this one.
 */
export function isTurnOverOnTerminal(
  presence: { isTurnRunning: boolean; turnStartedAt?: number | null },
  status: TerminalStatus,
): boolean {
  const startedAt = presence.turnStartedAt ?? null
  const isNewerThanTurn = status.changedAt !== null && startedAt !== null && status.changedAt > startedAt

  return presence.isTurnRunning && status.reading.turn === 'ended' && isNewerThanTurn
}
