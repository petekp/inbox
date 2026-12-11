import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { readHcGet } from './terminal-status'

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

/** An agy process: its pid, its start time as `ps` prints it, which tells it from a later process with the same pid, and its command line. */
type AgyProcess = { pid: number; startedAt: string; command: string }

/** Reads an agy process with one `ps`, or null when `ps` could not. `lstart` prints the start time as five words. */
async function readAgyProcess(run: Run, pid: number): Promise<AgyProcess | null> {
  const opts = { cwd: '/', timeoutMs: RUN_TIMEOUT_MS }
  const ps = await run(['ps', '-ww', '-o', 'lstart=', '-o', 'command=', '-p', String(pid)], opts).catch(() => null)
  const words = ps?.code === 0 ? ps.stdout.trim().split(/\s+/) : []
  if (words.length < 6) return null

  return { pid, startedAt: words.slice(0, 5).join(' '), command: words.slice(5).join(' ') }
}

/**
 * Whether this agy process runs the host, decided at its first hook and saved in `dir` under its pid and start time,
 * so later hooks read the decision instead of running `hc get` again. `agyPid` is the hook's parent pid, or the MCP
 * server's: agy starts both as its children.
 */
export async function hostActivation({
  run,
  hc,
  agyPid,
  env,
  dir,
}: {
  run: Run
  hc: string
  agyPid: number
  env: Readonly<Record<string, string | undefined>>
  dir: string
}): Promise<Activation> {
  const agy = await readAgyProcess(run, agyPid)
  if (agy === null) return { isHost: false, why: 'the parent process is not agy' }
  const saved = join(dir, `${agy.pid}-${agy.startedAt.replace(/[^\w]+/g, '-')}.json`)
  const decided = await readFile(saved, 'utf8')
    .then(text => JSON.parse(text) as Activation)
    .catch(() => null)
  if (decided !== null) return decided
  const terminal = env.HC_TERMINAL_ID?.trim() || null
  const got =
    terminal === null
      ? null
      : await run([hc, 'get', terminal, '--json'], { cwd: '/', timeoutMs: RUN_TIMEOUT_MS }).catch(() => null)
  const foregroundPid = got?.code === 0 ? readHcGet(got.stdout).foregroundPid : null
  const decision = activation({ agyPid, command: agy.command, terminal, foregroundPid })
  await mkdir(dir, { recursive: true })
  await writeFile(saved, JSON.stringify(decision))

  return decision
}
