import type { Run } from '../domain/gh'

const PS_TIMEOUT_MS = 5000

/**
 * How long after a Codex CLI starts, a detached daemon it starts for itself can start. In a test VM, Codex 0.171 started
 * its daemon 24 s after the CLI.
 */
const OWN_DAEMON_START_SECONDS = 30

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
  '--strict-config',
  '--oss',
  '--dangerously-bypass-hook-trust',
  '--remote',
]

/** Codex 0.172.0 options that take the next argument as their value. */
const VALUE_OPTIONS = new Set([
  '-c',
  '--config',
  '--enable',
  '--disable',
  '--remote',
  '--remote-auth-token-env',
  '-i',
  '--image',
  '-m',
  '--model',
  '--local-provider',
  '-p',
  '--profile',
  '-s',
  '--sandbox',
  '-C',
  '--cd',
  '--add-dir',
  '-a',
  '--ask-for-approval',
])

/** Options that print and exit, opening no conversation. */
const PRINT_OPTIONS = ['-h', '--help', '-V', '--version']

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

/**
 * The arguments after the Codex program in `argv`. An npm install runs `node …/bin/codex.js`, so the program can be
 * the second word.
 */
function codexArgs(argv: readonly string[]): readonly string[] {
  const at = argv.findIndex(a => /(^|\/)codex(\.js)?$/.test(a))
  return argv.slice(at === -1 ? 1 : at + 1)
}

/** The subcommand in `args`, skipping each option's value, or undefined when it names none. */
function commandOf(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') return undefined
    if (!arg.startsWith('-')) return arg
    if (VALUE_OPTIONS.has(arg)) i++
  }
  return undefined
}

/** Whether a Codex CLI started with `argv` opens a conversation that joins the shared daemon when one runs. */
function joinsSharedDaemon(argv: readonly string[]): boolean {
  const args = codexArgs(argv)
  const command = commandOf(args)
  const isPrintOnly = args.some(a => PRINT_OPTIONS.includes(a))
  const isOwnServer = args.some(isOwnServerOption)

  return !isPrintOnly && !isOwnServer && !(command !== undefined && NO_CONVERSATION_COMMANDS.has(command))
}

/** One line of `ps -o pid=,ppid=,etime=,command=`. */
type Process = { pid: number; parent: number; elapsedSeconds: number; command: string }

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
      ? [{ pid: Number(m[1]), parent: Number(m[2]), elapsedSeconds, command: m[4] ?? '' }]
      : []
  })
}

/**
 * Whether the Codex CLI `cli` runs on the shared daemon, from the processes running now. It does when its options let
 * it join the daemon and a daemon runs that it started, or that started before it, which it joins. A daemon it
 * started descends from it, as from an npm install's `node` through the native CLI, or is a detached process that
 * started soon after it.
 */
export function isOnSharedDaemon(cli: ForegroundProcess, stdout: string): boolean {
  const processes = processesOf(stdout)
  const own = processes.find(p => p.pid === cli.pid)
  if (!own || !joinsSharedDaemon(cli.argv)) return false

  const parents = new Map(processes.map(p => [p.pid, p.parent]))
  const descendsFromCli = (pid: number) => {
    const seen = new Set<number>()
    for (let at = parents.get(pid); at !== undefined && at > 1 && !seen.has(at); at = parents.get(at)) {
      if (at === own.pid) return true
      seen.add(at)
    }
    return false
  }

  return processes.some(
    p =>
      isSharedDaemon(p.command) &&
      (descendsFromCli(p.pid) || p.elapsedSeconds >= own.elapsedSeconds - OWN_DAEMON_START_SECONDS),
  )
}

/** Whether the Codex CLI `cli` on this machine runs on the shared daemon. False when ps cannot tell. */
export async function codexOnSharedDaemon(cli: ForegroundProcess, run: Run): Promise<boolean> {
  const r = await run(['ps', '-xo', 'pid=,ppid=,etime=,command='], { cwd: '/', timeoutMs: PS_TIMEOUT_MS }).catch(
    () => null,
  )

  return r?.code === 0 && isOnSharedDaemon(cli, r.stdout)
}
