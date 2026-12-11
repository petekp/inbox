import type { Run } from '../../core/domain/gh'

const RUN_TIMEOUT_MS = 5000

/** Options that make agy answer one prompt and exit. `--prompt-interactive` stays interactive, so only exact flags count. */
const PRINT_FLAGS = ['-p', '--print', '--prompt']

const isPrintFlag = (arg: string) => PRINT_FLAGS.some(flag => arg === flag || arg.startsWith(`${flag}=`))

/** What decides whether an agy process runs the inbox host. */
export type ActivationFacts = {
  agyPid: number
  /** The process's command line as `ps` prints it, or null when `ps` could not read it. */
  command: string | null
  /** `HC_TERMINAL_ID`, the Herdr terminal agy was started in, or null outside Herdr. */
  terminal: string | null
  /** The pid of the program in that terminal's foreground, as `hc get` reports it, or null when it could not say. */
  foregroundPid: number | null
}

type Activation = { isHost: true; terminal: string } | { isHost: false; why: string }

/**
 * The words after the agy program in a command line. `ps` joins the arguments with spaces, so the program is the
 * first word that ends in `agy`. Null when no word does.
 */
function agyArgs(command: string): string[] | null {
  const words = command.trim().split(/\s+/)
  const at = words.findIndex(word => /(^|\/)agy$/.test(word))

  return at === -1 ? null : words.slice(at + 1)
}

/**
 * Whether this agy process runs the host: agy's interactive TUI, in a Herdr terminal whose foreground program is this
 * process. Every agy process loads the plugin and inherits `HC_TERMINAL_ID`, including `agy -p`, `agy acp`, the
 * inbox model's calls and a TUI started from another agy's shell, so each of those must stay out.
 */
export function activation(f: ActivationFacts): Activation {
  const args = f.command === null ? null : agyArgs(f.command)
  if (args === null) return { isHost: false, why: 'the parent process is not agy' }
  if (args.some(isPrintFlag)) return { isHost: false, why: 'agy runs one prompt and exits' }
  const first = args[0]
  if (first !== undefined && !first.startsWith('-')) return { isHost: false, why: `agy runs its ${first} command` }
  if (f.terminal === null) return { isHost: false, why: 'agy runs outside a Herdr terminal' }
  if (f.foregroundPid !== f.agyPid) return { isHost: false, why: "agy is not the terminal's foreground program" }

  return { isHost: true, terminal: f.terminal }
}

/** The foreground pid in what `hc get --json` printed, or null. */
function foregroundPidOf(stdout: string): number | null {
  try {
    const got = JSON.parse(stdout) as { foreground?: { pid?: unknown } } | null
    const pid = got?.foreground?.pid

    return typeof pid === 'number' ? pid : null
  } catch {
    return null
  }
}

/**
 * Collects the facts for `activation`. `agyPid` is the hook's parent pid, or the MCP server's: agy starts both as its
 * children.
 */
export async function readActivationFacts(
  run: Run,
  hc: string,
  agyPid: number,
  env: Readonly<Record<string, string | undefined>>,
): Promise<ActivationFacts> {
  const terminal = env.HC_TERMINAL_ID?.trim() || null
  const opts = { cwd: '/', timeoutMs: RUN_TIMEOUT_MS }
  const [ps, got] = await Promise.all([
    run(['ps', '-ww', '-o', 'command=', '-p', String(agyPid)], opts).catch(() => null),
    terminal === null ? null : run([hc, 'get', terminal, '--json'], opts).catch(() => null),
  ])
  const command = ps?.code === 0 && ps.stdout.trim() !== '' ? ps.stdout.trim() : null

  return { agyPid, command, terminal, foregroundPid: got?.code === 0 ? foregroundPidOf(got.stdout) : null }
}
