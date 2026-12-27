import { readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import { herdrAppHome, herdrTarget } from '../../core/remote/herdr'
import { herdrModNow } from '../../core/remote/herdr-install'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { startFiles } from '../../node-host/press-files'
import { readHcGet } from './terminal-status'

const RUN_TIMEOUT_MS = 5000

const PRINT_FLAGS = ['-p', '--print', '--prompt']
const INTERACTIVE_PROMPT_FLAGS = ['-i', '--prompt-interactive']

const VALUE_FLAGS = new Set([
  '-r',
  '--resume',
  '--conversation',
  '--effort',
  '--project',
  '--log-file',
  '--input-format',
  '--json-schema',
  '-m',
  '--model',
  '--mode',
  '--agent',
  '--settings',
  '--output-format',
  '--print-timeout',
  '--gemini-dir',
  '--app-data-dir',
  '-C',
  '--cwd',
  '--workspace',
  '--add-dir',
  '--permission-mode',
  '--allowed-tools',
  '--disallowed-tools',
  '--max-turns',
  '--timeout',
])

const matchesFlag = (arg: string, flags: readonly string[]) =>
  flags.some(flag => arg === flag || arg.startsWith(`${flag}=`))

type Env = Readonly<Record<string, string | undefined>>

/** What decides whether an agy process runs the inbox host. */
export type ActivationFacts = {
  agyPid: number
  /** The agy process's argv, or null when `ps` could not read it. */
  args: readonly string[] | null
  /** `HC_TERMINAL_ID`, the Herdr app terminal agy was started in, or null outside one, as in a Herdr pane. */
  terminal: string | null
  /** The pid of the program in that terminal's foreground, as `hc get` reports it, or null when it could not say. */
  foregroundPid: number | null
  /**
   * Whether the Herdr look is installed, or missing with a saved yes, which the server's start then installs, from
   * `herdrModNow` in `core/remote/herdr-install.ts`.
   */
  hasHerdrLook: boolean
  /** The `<pid>-<start>` stem identifying this agy process, used as its tracker file name. */
  process: string
  /** The agy binary path from `ps`, or null when unknown. */
  agyPath: string | null
  /** Whether the parent process is the Antigravity desktop app's language server. */
  isDesktop?: boolean
}

export type Activation =
  | { isHost: true; mode: 'herdr'; terminal: string; process: string; agyPath: string | null }
  | { isHost: true; mode: 'desktop'; process: string; agyPath: string | null }
  | { isHost: false; why: string }
  /** No decision was saved, since `ps` or `hc get` could not say: a later check may decide. */
  | { isHost: false; why: string; isUndecided: true }

const isAgyProgram = (path: string) => /(^|\/)agy$/.test(path)
const isLanguageServer = (path: string) => /(^|\/)language_server(?:\.exe)?$/.test(path)

function isDesktopApp(command: string, program: string | null = null): boolean {
  const first = program ?? command.trim().split(/\s+/)[0] ?? ''
  if (!isLanguageServer(first)) return false

  return (
    /--override_ide_name(?:=|\s+)antigravity(?:\s|$)/.test(command) ||
    /--app_data_dir(?:=|\s+)antigravity(?:\s|$)/.test(command) ||
    /Antigravity\.app\/Contents\/Resources\/bin\/language_server/.test(first)
  )
}

/**
 * The agy program and the words after it in a `ps` command line. `program` is argv[0] as `ps -o comm=` prints it, which
 * keeps a path that has spaces whole; without it, the program is the first word that ends in `agy`.
 */
function agyCommand(command: string, program: string | null = null): { agyPath: string; args: string[] } | null {
  const isProgramFirst =
    program !== null && isAgyProgram(program) && (command === program || command.startsWith(`${program} `))
  if (isProgramFirst) return { agyPath: program, args: command.slice(program.length).split(/\s+/).filter(Boolean) }
  const words = command.trim().split(/\s+/).filter(Boolean)
  const at = words.findIndex(isAgyProgram)
  if (at === -1) return null
  const bin = words[at]
  if (bin === undefined) return null

  return { agyPath: bin, args: words.slice(at + 1) }
}

/**
 * The words after the agy program in a `ps` command line. `ps` joins argv with spaces, so the program is the first
 * word that ends in `agy`. Null when no word does.
 */
export function agyArgs(command: string): string[] | null {
  return agyCommand(command)?.args ?? null
}

function nonInteractiveWhy(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === undefined || arg === '--') return null
    if (matchesFlag(arg, PRINT_FLAGS)) return 'agy runs one prompt and exits'
    // `ps` splits multi-word `-i` prompts on spaces, so words after an interactive prompt flag are prompt text.
    if (matchesFlag(arg, INTERACTIVE_PROMPT_FLAGS)) return null
    if (arg.startsWith('-')) {
      const next = args[i + 1]
      const takesNextValue = !arg.includes('=') && VALUE_FLAGS.has(arg) && next !== undefined && !next.startsWith('-')
      if (takesNextValue) i += 1
      continue
    }

    return `agy runs its ${arg} command`
  }

  return null
}

/**
 * Whether this agy process runs the host: interactive agy, in a Herdr terminal with the look installed, as that
 * terminal's foreground program.
 */
export function activation(f: ActivationFacts): Activation {
  if (f.isDesktop) return { isHost: true, mode: 'desktop', process: f.process, agyPath: null }
  if (f.args === null) return { isHost: false, why: 'the parent process is not agy' }
  const mode = nonInteractiveWhy(f.args)
  if (mode !== null) return { isHost: false, why: mode }
  if (f.terminal === null) return { isHost: false, why: 'agy runs outside a Herdr terminal' }
  if (!f.hasHerdrLook) return { isHost: false, why: 'the Herdr inbox look is not installed' }
  if (f.foregroundPid !== f.agyPid) return { isHost: false, why: "agy is not the terminal's foreground program" }

  return {
    isHost: true,
    mode: 'herdr',
    terminal: f.terminal,
    process: f.process,
    agyPath: f.agyPath,
  }
}

const processKey = (owner: AgyProcess) => `${owner.pid}-${owner.startedAt.replace(/[^\w]+/g, '-')}`

/** A server can still be winding down while the replacement owns a live turn. */
export async function hasProcessEnded(run: Run, owner: string, isRunning: (pid: number) => boolean): Promise<boolean> {
  const pid = Number(owner.split('-')[0])
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  if (!isRunning(pid)) return true
  const current = await readAgyProcess(run, pid)
  return current !== null && processKey(current) !== owner
}

/** `program` is undefined when `ps -o comm=` failed, and null when it printed nothing. */
type AgyProcess = { pid: number; startedAt: string; command: string; program: string | null | undefined }

/**
 * `ps -o lstart=` in C/UTC prints five words and pads them with spaces, then `command=` follows as `ps` prints it. `ps`
 * joins argv with spaces, so the program is read on its own with `comm=`, which on macOS prints argv[0] whole. Without
 * it the path could be cut at a space, so a failed `comm=` read leaves the program unread.
 */
const PS_LINE = /^\s*(\S+(?:\s+\S+){4})\s+(\S.*)$/

async function readAgyProcess(run: Run, pid: number): Promise<AgyProcess | null> {
  const opts = { cwd: '/', timeoutMs: RUN_TIMEOUT_MS, env: { LC_ALL: 'C', TZ: 'UTC' } }
  const [ps, comm] = await Promise.all([
    run(['ps', '-ww', '-o', 'lstart=', '-o', 'command=', '-p', String(pid)], opts).catch(() => null),
    run(['ps', '-ww', '-o', 'comm=', '-p', String(pid)], opts).catch(() => null),
  ])
  const [, startedAt, command] = (ps?.code === 0 && PS_LINE.exec(ps.stdout.replace(/\n$/, ''))) || []
  if (startedAt === undefined || command === undefined) return null
  const program = comm?.code === 0 ? comm.stdout.replace(/\n$/, '') || null : undefined

  return { pid, startedAt: startedAt.split(/\s+/).join(' '), command, program }
}

/**
 * The format of a saved decision. Format 2 added whole-path agy reads; format 3 adds Antigravity desktop host mode, so
 * older `isHost: false` decisions are re-evaluated while older `isHost: true` Herdr decisions keep their answer.
 */
const DECISION_FORMAT = 3

function parseSavedDecision(text: string): { decision: Activation; isCurrent: boolean } | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const isCurrent = record.format === DECISION_FORMAT
    if (record.isHost === true && record.mode === 'desktop' && typeof record.process === 'string')
      return { decision: { isHost: true, mode: 'desktop', process: record.process, agyPath: null }, isCurrent }
    const isValidHerdrHost =
      record.isHost === true &&
      (record.mode === 'herdr' || record.mode === undefined) &&
      typeof record.terminal === 'string' &&
      typeof record.process === 'string' &&
      (record.agyPath === null || typeof record.agyPath === 'string')
    if (isValidHerdrHost)
      return {
        decision: {
          isHost: true,
          mode: 'herdr',
          terminal: record.terminal as string,
          process: record.process as string,
          agyPath: record.agyPath as string | null,
        },
        isCurrent,
      }
    if (record.isHost === false && typeof record.why === 'string')
      return { decision: { isHost: false, why: record.why }, isCurrent }

    return null
  } catch {
    return null
  }
}

const DECISION_FILE = /^(\d+)-.+\.json$/

async function pruneStaleDecisions(dir: string, keepFile: string, isRunning: (pid: number) => boolean): Promise<void> {
  const entries = await readdir(dir).catch(() => [])
  await Promise.all(
    entries.map(async entry => {
      if (entry === keepFile) return
      const match = DECISION_FILE.exec(entry)
      const pid = match ? Number(match[1]) : 0
      const isStale = Number.isSafeInteger(pid) && pid > 0 && !isRunning(pid)
      if (isStale) await unlink(join(dir, entry)).catch(() => undefined)
    }),
  )
}

async function runHcGet(run: Run, hc: readonly string[], terminal: string): Promise<Awaited<ReturnType<Run>> | null> {
  for (const bin of hc) {
    const result = await run([bin, 'get', terminal, '--json'], { cwd: '/', timeoutMs: RUN_TIMEOUT_MS }).catch(
      () => null,
    )
    if (result === null || result.code === UNSTARTABLE_CODE) continue

    return result
  }

  return null
}

/**
 * Decides once per agy process (pid and start time) and saves the decision under `dir` by atomic rename. Prunes
 * decisions of processes that no longer run. Saves no decision, and answers undecided, when `ps` could not read the
 * process, or its program before a decision was saved, or `hc get` failed to run, exited non-zero, or reported no
 * foreground pid. A decision saved in an earlier format keeps its answer, since the terminal may now run another program
 * in front of agy, and reads only the agy path again.
 */
export async function hostActivation({
  run,
  hc,
  agyPid,
  env,
  dir,
  isRunning,
}: {
  run: Run
  hc: readonly string[]
  agyPid: number
  env: Env
  dir: string
  isRunning(pid: number): boolean
}): Promise<Activation> {
  const agy = await readAgyProcess(run, agyPid)
  if (agy === null) return { isHost: false, why: 'the parent process is not agy', isUndecided: true }
  const processId = processKey(agy)
  const fileName = `${processId}.json`
  const saved = join(dir, fileName)
  const decided = await readFile(saved, 'utf8')
    .then(parseSavedDecision)
    .catch(() => null)
  if (decided?.isCurrent) return decided.decision
  if (agy.program === undefined) return { isHost: false, why: 'the parent process is not agy', isUndecided: true }
  if (decided?.decision.isHost) {
    const { decision } = decided
    const upgraded =
      decision.mode === 'herdr'
        ? { ...decision, agyPath: agyCommand(agy.command, agy.program)?.agyPath ?? null }
        : decision
    await atomicWritePrivateFile(saved, JSON.stringify({ ...upgraded, format: DECISION_FORMAT }))
    return upgraded
  }
  if (decided && !isDesktopApp(agy.command, agy.program)) {
    await atomicWritePrivateFile(saved, JSON.stringify({ ...decided.decision, format: DECISION_FORMAT }))
    return decided.decision
  }

  await pruneStaleDecisions(dir, fileName, isRunning)

  if (isDesktopApp(agy.command, agy.program)) {
    const decision = activation({
      agyPid,
      args: null,
      terminal: null,
      foregroundPid: null,
      hasHerdrLook: false,
      process: processId,
      agyPath: null,
      isDesktop: true,
    })
    await atomicWritePrivateFile(saved, JSON.stringify({ ...decision, format: DECISION_FORMAT }))
    return decision
  }

  const parsed = agyCommand(agy.command, agy.program)
  const args = parsed?.args ?? null
  const agyPath = parsed?.agyPath ?? null
  const target = herdrTarget(env)
  const terminal = target?.kind === 'terminal' ? target.terminal.trim() || null : null
  const appHome = herdrAppHome(env)
  const hasHerdrLook =
    appHome !== null &&
    (await herdrModNow(startFiles, appHome).then(
      mod => mod.installed !== 'missing' || mod.answer === 'yes',
      () => false,
    ))

  const needsTerminalCheck = args !== null && nonInteractiveWhy(args) === null && terminal !== null && hasHerdrLook
  let foregroundPid: number | null = null
  if (needsTerminalCheck) {
    const got = await runHcGet(run, hc, terminal)
    if (got === null || got.code !== 0)
      return { isHost: false, why: 'could not read the Herdr terminal', isUndecided: true }
    foregroundPid = readHcGet(got.stdout).foregroundPid
    if (foregroundPid === null)
      return { isHost: false, why: "agy is not the terminal's foreground program", isUndecided: true }
  }

  const decision = activation({
    agyPid,
    args,
    terminal,
    foregroundPid,
    hasHerdrLook,
    process: processId,
    agyPath,
  })
  await atomicWritePrivateFile(saved, JSON.stringify({ ...decision, format: DECISION_FORMAT }))

  return decision
}
