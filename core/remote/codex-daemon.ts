import type { Run } from '../domain/gh'

const PS_TIMEOUT_MS = 5000

/** How many parent processes to look through between a CLI and the daemon it started. */
const MAX_ANCESTORS = 6

/**
 * Whether a command is the app server a Codex CLI starts as a daemon for every CLI, which listens on a Unix socket and
 * runs managed. The ChatGPT app's own app server and a `--no-daemon` CLI's run without those options.
 */
export const isSharedDaemon = (command: string) =>
  /(^|\/)codex\s.*\bapp-server\b/.test(command) && /--managed-daemon\b|--listen[ =]unix:\/\//.test(command)

/**
 * Codex CLI options that keep it off the shared daemon: each makes it run its own app server, as Codex 0.172.0 does,
 * or connect to a remote one.
 */
const OWN_SERVER_OPTIONS = [
  '--no-daemon',
  '-c',
  '--config',
  '--enable',
  '--disable',
  '--search',
  '--dangerously-bypass-hook-trust',
  '--remote',
]

/** Codex 0.172.0 subcommands that open no conversation in the terminal. `resume` and `fork` open one. */
const NO_CONVERSATION_COMMANDS = new Set([
  'agents',
  'exec',
  'e',
  'review',
  'login',
  'logout',
  'mcp',
  'mcp-server',
  'plugin',
  'app-server',
  'remote-control',
  'app',
  'completion',
  'update',
  'doctor',
  'sandbox',
  'debug',
  'apply',
  'a',
  'queue',
  'archive',
  'delete',
  'migrate-rollouts',
  'migrate-nfs-db',
  'unarchive',
  'cloud',
  'exec-server',
  'features',
  'help',
])

/** The process a terminal runs in its foreground, as Herdr reports it. */
export type ForegroundProcess = { pid: number; argv: readonly string[] }

const isOwnServerOption = (arg: string) =>
  OWN_SERVER_OPTIONS.some(o => arg === o || arg.startsWith(`${o}=`) || (o === '-c' && arg.startsWith('-c')))

/** Whether a Codex CLI started with `argv` joins the shared daemon when one runs. */
function joinsSharedDaemon(argv: readonly string[]): boolean {
  const args = argv.slice(1)
  const command = args.find(a => !a.startsWith('-'))

  return !args.some(isOwnServerOption) && !(command !== undefined && NO_CONVERSATION_COMMANDS.has(command))
}

/** One line of `ps -o pid=,ppid=,etime=,command=`. */
type Process = { pid: number; ppid: number; elapsedSeconds: number; command: string }

/** Seconds from ps's `etime`, which reads `[[dd-]hh:]mm:ss`. */
function secondsOf(etime: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime)
  if (!m) return null
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = m

  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)
}

function processesOf(stdout: string): Process[] {
  return stdout.split('\n').flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    const elapsedSeconds = m ? secondsOf(m[3] ?? '') : null
    return m && elapsedSeconds !== null
      ? [{ pid: Number(m[1]), ppid: Number(m[2]), elapsedSeconds, command: m[4] ?? '' }]
      : []
  })
}

/**
 * Whether the Codex CLI `cli` runs on the shared daemon, from the processes running now. It does when its options
 * let it join the daemon and a daemon runs that it started, or that ran before it started, since a CLI then joins it.
 */
export function isOnSharedDaemon(cli: ForegroundProcess, stdout: string): boolean {
  const processes = processesOf(stdout)
  const own = processes.find(p => p.pid === cli.pid)
  if (!own || !joinsSharedDaemon(cli.argv)) return false
  const byPid = new Map(processes.map(p => [p.pid, p]))
  const isStartedByCli = (p: Process) => {
    let current: Process | undefined = p
    for (let level = 0; level < MAX_ANCESTORS && current; level++) {
      if (current.ppid === cli.pid) return true
      current = byPid.get(current.ppid)
    }
    return false
  }

  return processes.some(p => isSharedDaemon(p.command) && (isStartedByCli(p) || p.elapsedSeconds >= own.elapsedSeconds))
}

/** Whether the Codex CLI `cli` on this machine runs on the shared daemon. False when ps cannot tell. */
export async function codexOnSharedDaemon(cli: ForegroundProcess, run: Run): Promise<boolean> {
  const r = await run(['ps', '-xo', 'pid=,ppid=,etime=,command='], { cwd: '/', timeoutMs: PS_TIMEOUT_MS }).catch(
    () => null,
  )

  return r?.code === 0 && isOnSharedDaemon(cli, r.stdout)
}
