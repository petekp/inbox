import type { Run } from '../../core/domain/gh'

/** A dialog agy has open, from its terminal status. */
type AgyDialog = { kind: 'permission' | 'question' | 'auth'; text: string }

/**
 * What the terminal's status says. `other-program` is a status from another program, or none, as when agy has exited.
 * `unreadable` is an antigravity status this build does not know, with the raw value, so the host logs it.
 */
type TerminalReading =
  | { state: 'working' | 'idle' | 'done' }
  | { state: 'error'; msg: string }
  | { state: 'blocked'; dialog: AgyDialog }
  | { state: 'other-program' }
  | { state: 'unreadable'; raw: unknown }

/** One status of the session's terminal: what it read, and when Herdr saw it change. */
export type TerminalStatus = { reading: TerminalReading; changedAt: number | null }

/**
 * At launch agy reports a sign-in dialog for about half a second while it signs in with its saved token, then idle.
 * A sign-in dialog counts once it has lasted this long.
 */
export const SIGN_IN_SETTLE_MS = 3000

/**
 * How long a turn the terminal shows done or failed waits for its Stop hook, which can land after the status: the hook
 * starts Node and waits for the state lock. A turn whose Stop has not come by then lost its end.
 */
export const STOP_GRACE_MS = 15_000

const SIMPLE_STATES = ['working', 'idle', 'done'] as const
const DIALOG_KINDS = ['permission', 'question', 'auth'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Reads the status Herdr keeps from agy's OSC 7501 reports. `working` runs a turn, and its `msg` is only a title.
 * `done` follows a finished turn and stays until the next input. `idle` follows Esc, a denied permission, launch and
 * /clear. `error` follows a failed turn and keeps its message for the stop.
 */
export function readTerminalStatus(status: unknown): TerminalReading {
  if (status === null || status === undefined) return { state: 'other-program' }
  if (!isRecord(status)) return { state: 'unreadable', raw: status }
  if (status.app !== 'antigravity') return { state: 'other-program' }
  const simpleState = SIMPLE_STATES.find(s => s === status.state)
  if (simpleState) return { state: simpleState }
  if (status.state === 'error') return { state: 'error', msg: typeof status.msg === 'string' ? status.msg : '' }
  const kind = DIALOG_KINDS.find(k => k === status.kind)
  if (status.state !== 'blocked' || !kind) return { state: 'unreadable', raw: status }

  return { state: 'blocked', dialog: { kind, text: typeof status.msg === 'string' ? status.msg : '' } }
}

/**
 * Reads what `hc get <terminal> --json` printed: the status, and the pid of the terminal's foreground program, which
 * the host reads at each status change.
 */
export function readHcGet(stdout: string): { status: TerminalStatus; foregroundPid: number | null } {
  let got: unknown
  try {
    got = JSON.parse(stdout)
  } catch {
    return { status: { reading: { state: 'unreadable', raw: stdout }, changedAt: null }, foregroundPid: null }
  }
  if (!isRecord(got))
    return { status: { reading: { state: 'unreadable', raw: got }, changedAt: null }, foregroundPid: null }
  const changedAt = typeof got.status_ms === 'number' ? got.status_ms : null
  const pid = isRecord(got.foreground) ? got.foreground.pid : null

  return {
    status: { reading: readTerminalStatus(got.status), changedAt },
    foregroundPid: typeof pid === 'number' ? pid : null,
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

/**
 * What a status means for the turn the hooks left running. Esc and a denied permission end a turn with no Stop hook,
 * and agy then reports `idle`, so the turn ends now. `done` and `error` wait for the Stop. `working` again means the
 * turn runs on. A status from before the turn started belongs to an earlier turn.
 */
export function turnEndSign(
  presence: { isTurnRunning: boolean; turnStartedAt?: number | null },
  status: TerminalStatus,
): 'end-now' | 'await-stop' | 'running' | 'none' {
  const startedAt = presence.turnStartedAt ?? null
  const isNewerThanTurn = status.changedAt !== null && startedAt !== null && status.changedAt > startedAt
  if (!presence.isTurnRunning || !isNewerThanTurn) return 'none'
  switch (status.reading.state) {
    case 'idle':
      return 'end-now'
    case 'done':
    case 'error':
      return 'await-stop'
    case 'working':
      return 'running'
    default:
      return 'none'
  }
}

/** A draft can outlast Herdr's draft_wait. Only inspect the visible screen, never scroll the terminal or save its text. */
export function emptyPrompt(stdout: string): boolean {
  try {
    const result: unknown = JSON.parse(stdout)
    if (!isRecord(result) || result.how !== 'screen' || result.complete !== true || typeof result.text !== 'string')
      return false
    const lines = result.text.trimEnd().split(/\r?\n/)
    const rule = lines.at(-2)
    const hasFooter = /^\? for shortcuts(?:\s|$)/.test(lines.at(-1) ?? '')
    const framed = rule !== undefined && /^─+$/.test(rule) && lines.at(-4) === rule
    return hasFooter && framed && lines.at(-3) === '>'
  } catch {
    return false
  }
}

export async function canType(run: Run, hc: string, terminal: string, agyPid: number): Promise<boolean> {
  const options = { cwd: '/', timeoutMs: 5000 }
  const got = await run([hc, 'get', terminal, '--json'], options)
  if (got.code !== 0) return false
  const { foregroundPid, status } = readHcGet(got.stdout)
  if (foregroundPid !== agyPid) return false
  const state = status.reading.state
  if (state !== 'done' && state !== 'idle' && state !== 'error') return false
  const screen = await run([hc, 'read', terminal, '--lines', '0', '--json'], options)
  return screen.code === 0 && emptyPrompt(screen.stdout)
}
