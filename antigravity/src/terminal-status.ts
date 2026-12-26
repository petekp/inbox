import type { Run } from '../../core/domain/gh'

/** A dialog agy has open, from its terminal status. */
type AgyDialog = { kind: 'permission' | 'question' | 'auth'; text: string }

/**
 * What the terminal's status says. `other-program` is a status from another program, or none, as when agy has exited.
 * `unreadable` is an antigravity status this build does not know, with the raw value, so the host logs it.
 */
type TerminalReading =
  | { state: 'working' | 'idle' | 'done' | 'plan-review' }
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

/** The `msg` of agy's blocked status from the reply that offers a plan until its artifact is approved in `/artifact`. */
const PLAN_REVIEW = 'Approve plan'

/**
 * Reads the status Herdr keeps from agy's OSC 7501 reports. `working` runs a turn or, after a reply, a
 * background command, and its `msg` is only a title. `done` follows a finished turn and stays until the next input. `idle` follows Esc, a denied permission, launch and
 * /clear. `error` follows a failed turn and keeps its message for the stop. `plan-review` is the status agy calls
 * blocked while a plan waits: no dialog is open, and agy takes the next message as the answer to the plan.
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
  if (kind === 'permission' && status.msg === PLAN_REVIEW) return { state: 'plan-review' }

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
 * and agy then reports `idle`, so the turn ends now. `done`, `error` and `plan-review` wait for the Stop. `working` again means the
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
    case 'plan-review':
      return 'await-stop'
    case 'working':
      return 'running'
    default:
      return 'none'
  }
}

/**
 * What agy's visible prompt shows: empty, a draft, or a screen whose prompt the host does not recognize, with why.
 * `wait` covers a terminal that is not agy at its prompt right now, as while a turn runs.
 */
export type PromptReading = { is: 'empty' } | { is: 'draft' } | { is: 'wait' } | { is: 'unrecognized'; why: string }

const unrecognized = (why: string): PromptReading => ({ is: 'unrecognized', why })

/** The hints agy shows in its empty prompt after the person switches its mode, until they type. */
const MODE_HINTS = [
  'Plan mode: research & plan only (shift+tab to cycle)',
  'Accept-edits mode: file edits auto-approved (shift+tab to cycle)',
  'Auto mode: edits & safe commands auto-approved (shift+tab to cycle)',
]

/** Whether the prompt's line shows a mode hint, which agy cuts with dots one column short of the prompt's rule. */
function isModeHint(line: string, ruleWidth: number): boolean {
  const text = line.replace(/^> /, '')
  const shown = text.replace(/(?:\.{3}|…)$/, '')
  const isCut = shown !== text && line.length >= ruleWidth - 1

  return MODE_HINTS.some(hint => hint === text || (isCut && hint.startsWith(shown)))
}

/** The first line of the review `/artifact` opens below the empty prompt. Its keys approve or reject a plan. */
const ARTIFACT_REVIEW = /^(?:Action required \(|Artifacts$)/

/** A line of the box agy draws under its prompt while commands or subagents run in the background. */
const BACKGROUND_LINE = /^ {2}(?:● |↓ \d+ more$)/

/**
 * Reads agy's prompt from `hc read --lines 0 --json`: the last box of two rules, above the box of background
 * work when agy shows one. Text in the box is a draft, as is a command menu below it. An empty box counts only with agy's "? for shortcuts" footer alone below it, which agy shows
 * at every width. Reads only the visible screen, never scrolls the terminal or saves its text.
 */
export function readPrompt(stdout: string): PromptReading {
  let result: unknown
  try {
    result = JSON.parse(stdout)
  } catch {
    return unrecognized('hc read did not return the screen')
  }
  if (!isRecord(result) || result.how !== 'screen' || result.complete !== true || typeof result.text !== 'string')
    return unrecognized('hc read did not return the whole screen')
  const screen = result.text.trimEnd().split(/\r?\n/)
  const isRule = (line: string) => /^─+$/.test(line)
  const last = screen.findLastIndex(isRule)
  const aboveLast = last > 0 ? screen.slice(0, last).findLastIndex(isRule) : -1
  const lastBox = screen.slice(aboveLast + 1, last)
  const hasBackgroundBox = aboveLast >= 0 && lastBox.length > 0 && lastBox.every(line => BACKGROUND_LINE.test(line))
  const lines = hasBackgroundBox ? [...screen.slice(0, aboveLast + 1), ...screen.slice(last + 1)] : screen
  const bottom = lines.findLastIndex(isRule)
  const top = bottom > 0 ? lines.slice(0, bottom).findLastIndex(isRule) : -1
  if (top < 0) return unrecognized("the inbox could not find agy's prompt on screen")
  const box = lines.slice(top + 1, bottom)
  const [first = ''] = box
  const isEmptyPrompt = box.length === 1 && (first === '>' || isModeHint(first, lines[bottom]?.length ?? 0))
  if (!isEmptyPrompt)
    return box[0]?.startsWith('>') ? { is: 'draft' } : unrecognized("the inbox could not read agy's prompt on screen")
  const below = lines.slice(bottom + 1).filter(line => line.trim() !== '')
  if (ARTIFACT_REVIEW.test(below[0] ?? '')) return { is: 'wait' }
  const footer = below.length === 1 ? (below[0] ?? '') : ''
  if (/^esc to canc/.test(footer)) return { is: 'wait' }

  return /^\? for shortcuts(?:\s|$)/.test(footer)
    ? { is: 'empty' }
    : unrecognized("the inbox could not find agy's prompt footer on screen")
}

/**
 * agy's prompt in `terminal`, read once `hc get` shows agy in front with no dialog open. agy reports `working` after a
 * reply for as long as a background command runs, and a plan's review can be open over the prompt, so only the screen
 * then says whether the prompt takes a message.
 */
export async function readAgyPrompt(run: Run, hc: string, terminal: string, agyPid: number): Promise<PromptReading> {
  const options = { cwd: '/', timeoutMs: 5000 }
  const got = await run([hc, 'get', terminal, '--json'], options)
  if (got.code !== 0) return { is: 'wait' }
  const { foregroundPid, status } = readHcGet(got.stdout)
  if (foregroundPid !== agyPid) return { is: 'wait' }
  const state = status.reading.state
  if (state === 'blocked' || state === 'other-program' || state === 'unreadable') return { is: 'wait' }
  const screen = await run([hc, 'read', terminal, '--lines', '0', '--json'], options)

  return screen.code === 0 ? readPrompt(screen.stdout) : unrecognized(`hc read exited ${screen.code}`)
}
