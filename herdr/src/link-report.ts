import { version } from '../../.claude-plugin/plugin.json'
import type { Run } from '../../core/domain/gh'
import { isRunningSession, parentsIn, type TerminalListEntry } from '../../core/remote/hc-terminals'
import { parentClaims } from '../../core/remote/session-parent'
import { ReadGate, type ReadContext } from './reads'

/** What the pane could read of another tool, in the words `docs/for-other-tools.md` gives. */
type Link = { with: string; what: string; state: 'read' | 'failed'; found: number; of: number; why: string | null }

type Terminal = Readonly<Record<string, unknown>>

const hasLabels = (t: Terminal): t is TerminalListEntry => typeof t.labels === 'object' && t.labels !== null

/** Whether the terminal runs a session that Coordinator's `fleet.parent` label, and no other, puts under another. */
const isCoordinatorsSubSession = (t: TerminalListEntry): boolean =>
  isRunningSession(t) && Boolean(t.labels['fleet.parent']) && !t.labels['inbox.parent']

/** `listed` is the terminals of every machine Herdr shows, or null when it gave no list. */
export function linksOf(listed: readonly Terminal[] | null): Link[] {
  const herdr = { with: 'herdr', what: 'terminals' }
  if (listed === null)
    return [{ ...herdr, state: 'failed', found: 0, of: 0, why: 'Herdr did not give its list of terminals' }]
  const read = listed.filter(hasLabels)
  const links: Link[] = [{ ...herdr, state: 'read', found: read.length, of: listed.length, why: null }]
  const hasCoordinatorLabel = read.some(t => Object.keys(t.labels).some(name => name.startsWith('fleet.')))
  if (!hasCoordinatorLabel) return links

  const parentOf = parentsIn(read, null)
  const reporting = read.filter(isCoordinatorsSubSession)
  const found = reporting.filter(t => parentOf(t, { ...parentClaims(t), herdr: null, domain: null }) !== null).length
  const what = 'which session a sub-session reports to'

  return [...links, { with: 'coordinator', what, state: 'read', found, of: reporting.length, why: null }]
}

/**
 * Replaces `links.json` in the state folder with `$1` in one step. Only a command here sees `XDG_STATE_HOME`. It first
 * removes what a write that was cut off left there.
 */
const WRITE_LINKS = [
  'sh',
  '-c',
  `umask 077
d="\${XDG_STATE_HOME:-$HOME/.local/state}/inbox"
mkdir -p "$d" || exit 1
find "$d" -maxdepth 1 -name 'links.tmp.*' -mmin +1 -delete
t=$(mktemp "$d/links.tmp.XXXXXX") || exit 1
printf '%s\\n' "$1" > "$t" && mv -f "$t" "$d/links.json" && exit 0
rm -f "$t"
exit 1`,
  'sh',
]

const CHECK_MS = 10_000
/** `docs/for-other-tools.md` tells a reader to trust no report over two hours old. */
const REWRITE_MS = 3_600_000

type LinkCalls = {
  terminals(): readonly Terminal[]
  isChecking(): boolean
  /** Runs a command on this computer. */
  run: Run
}

type TickContext = ReadContext<unknown> & { timer: { every(ms: number, fn: (cx: TickContext) => void): unknown } }

/** The links last written since the app started, and the write that runs. Every pane of the app shares them. */
type Launch = { written: { result: string; at: number } | null; writes: ReadGate }

const launch: Launch = { written: null, writes: new ReadGate() }

/**
 * Checks each `CHECK_MS` what the pane can read of Herdr and Coordinator, and writes it when it changed or the last
 * write is `REWRITE_MS` old. A write that failed runs again at the next check.
 */
export function startLinkReport(calls: LinkCalls, cx: TickContext, shared = launch): void {
  if (calls.isChecking()) return
  cx.timer.every(CHECK_MS, cx => {
    let listed: readonly Terminal[] | null = null
    try {
      listed = calls.terminals()
    } catch {
      /* The report says so. */
    }
    const links = linksOf(listed)
    const result = JSON.stringify(links)
    const isWritten = () => shared.written?.result === result && Math.abs(Date.now() - shared.written.at) < REWRITE_MS
    if (isWritten()) return
    shared.writes.run('links', true, cx, async () => {
      if (isWritten()) return
      const now = Date.now()
      const at = new Date(now).toISOString()
      const report = { format: 1, tool: 'inbox', version, links: links.map(link => ({ ...link, at })) }
      const { code } = await calls.run([...WRITE_LINKS, JSON.stringify(report)], { cwd: '/', timeoutMs: 5_000 })
      if (code === 0) shared.written = { result, at: now }
    })
  })
}
