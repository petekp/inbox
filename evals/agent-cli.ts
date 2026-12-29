import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { CLAUDE_CODE, guidanceText } from '../core/domain/model-text'
import { statusCarryText, closedText, inboxText } from '../core/domain/inbox-text'
import type { Host } from '../core/domain/model-text'
import type { Ledger } from '../types'
import { OMP } from '../omp/src/texts'
import { agentTools } from '../core/runtime/tools'
import type { Case } from './agent-checks'
import { programPath } from './agent-path'
import { IsolationError } from './eval-errors'
import {
  buildSandboxProfile,
  checkClaudeInit,
  checkOmpRunnerHome,
  HARNESS_NAMES,
  nodeAllowReadPaths,
} from './eval-isolation'
import { pressedNotes, PROBE } from './probe-tools'

export { PROBE }

export const TIMEOUT_MS = 300_000

/**
 * The guidance the agent reads, from the shipped text. It names the tools of the real inbox server; the stand-in
 * server is named probe instead, because an agent session that can reach a server named inbox lets the real
 * installed mod answer the calls and save them to the person's real inbox.
 */
export function guidance(host: Host): string {
  const text = guidanceText(host).replaceAll('mcp__inbox__', `mcp__${PROBE}__`)
  if (text.includes('inbox__')) throw new Error('guidanceText names a tool this eval does not map to the probe server')

  return text
}

export function message(c: Case, host: Host): string {
  const pressed = pressedNotes(host, c.pressedFirst)
  if (!c.ledger && !c.delegate) return [...pressed, c.prompt].join('\n\n')
  const ledger = upgradeLedger({ ...EMPTY, ...c.ledger } as Ledger)
  const carry = host === CLAUDE_CODE ? statusCarryText(ledger) : null
  const notes = [
    ...pressed,
    carry,
    inboxText(host, ledger, false, c.delegate ?? null),
    closedText(ledger.closed),
  ].filter(Boolean)

  return `${notes.join('\n')}\n\n${c.prompt}`
}

export function exec(args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; input?: string }) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    const [file = '', ...rest] = args
    const child = execFile(
      file,
      rest,
      { cwd: opts.cwd, env: opts.env, timeout: TIMEOUT_MS, maxBuffer: 1 << 26, encoding: 'utf8' },
      (err, stdout, stderr) =>
        resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout, stderr }),
    )
    child.stdin?.end(opts.input ?? '')
  })
}

export function lines(stdout: string): Record<string, any>[] {
  return stdout.split('\n').flatMap(l => {
    try {
      return [JSON.parse(l)]
    } catch {
      return []
    }
  })
}

export const PROBE_TOOLS = agentTools(CLAUDE_CODE).map(t => `mcp__${PROBE}__${t.name}`)

/**
 * Throws unless the session has exactly the connected probe server, exact expected tools, and only built-in plugins,
 * with the Skill tool and the plugin in folder `skillPlugin` when the run was given one.
 */
export function assertOnlyProbe(init: Record<string, any>, skillPlugin: string | null = null) {
  const tools = skillPlugin === null ? PROBE_TOOLS : [...PROBE_TOOLS, 'Skill']
  const problem = checkClaudeInit(init, PROBE, tools, skillPlugin)
  if (problem) throw new IsolationError(problem)
}

export function tomlString(s: string): string {
  return JSON.stringify(s)
}

/** Throws unless the omp session offers exactly its `bash` and the probe's tools, and no MCP server's tools. */
export function assertOnlyOmpProbe(toolsFile: string) {
  if (!existsSync(toolsFile)) throw new IsolationError('the omp probe wrote no tool list')
  const seen: { active: string[]; all: { name: string; source: string }[] } = JSON.parse(
    readFileSync(toolsFile, 'utf8'),
  )
  const wanted = ['bash', ...agentTools(OMP).map(t => t.name)].toSorted()
  if (seen.active.toSorted().join() !== wanted.join())
    throw new IsolationError(`omp's active tools are not just ${wanted.join(' and ')}: ${seen.active.join(', ')}`)
  const mcp = seen.all.filter(t => /mcp/i.test(t.source))
  if (mcp.length > 0) throw new IsolationError(`omp offers MCP tools: ${mcp.map(t => t.name).join(', ')}`)
}

function bothPaths(p: string | undefined): string[] {
  if (!p || !p.startsWith('/')) return []
  const out = [p]
  try {
    const real = realpathSync(p)
    if (real !== p) out.push(real)
  } catch {}
  return out
}

/**
 * A macOS sandbox profile for an omp or agy run in the case folder `dir`, built by `buildSandboxProfile`. Denies
 * reading the runner's whole home folder plus `CODEX_HOME` and `CLAUDE_CONFIG_DIR` (on both literal and real paths),
 * allowing only the host CLI binary itself and Node's runtime when installed inside a denied folder.
 */
function caseSandboxProfile(dir: string, program?: string): string {
  const home = homedir()
  const homePaths = bothPaths(home)
  const extraDenySubpaths = [
    ...homePaths.slice(1),
    ...bothPaths(process.env.CODEX_HOME),
    ...bothPaths(process.env.CLAUDE_CONFIG_DIR),
  ]
  const denied = [...homePaths, ...extraDenySubpaths]
  const allowReadLiterals: string[] = []
  const allowReadSubpaths: string[] = []
  if (program) {
    try {
      const resolved = programPath(program)
      allowReadLiterals.push(...bothPaths(resolved))
    } catch {}
  }
  const nodeAllow = nodeAllowReadPaths(bothPaths(process.execPath), denied)
  allowReadLiterals.push(...nodeAllow.literals)
  allowReadSubpaths.push(...nodeAllow.subpaths)

  return buildSandboxProfile(realpathSync(dir), {
    runnerHome: home,
    extraDenySubpaths,
    allowReadLiterals,
    allowReadSubpaths,
  })
}

/**
 * `caseSandboxProfile` with outbound IP connections allowed only on port 443, which omp needs for its model API. So
 * omp's shell reaches no server on the runner's machine, as Claude Code has no shell and Codex's read-only sandbox has
 * no network. agy keeps no network limit, since agy may talk to its own local server.
 */
export const ompSandboxProfile = (dir: string, program = 'omp'): string =>
  caseSandboxProfile(dir, program) +
  '(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "*:443"))'

/**
 * `caseSandboxProfile` with a narrowed form of the pseudo-terminal rule in macOS's application.sb, since agy's
 * `run_command` opens a pseudo-terminal for every shell command. A process may open /dev/ptmx for writing, and a
 * /dev/ttys device only when the kernel granted it the `com.apple.sandbox.pty` extension, as it does for the
 * pseudo-terminal the process opened. Apple's rule also allows the rest of `file-write*` on both, such as a change of
 * owner or mode, which a shell command needs on neither.
 */
export const agySandboxProfile = (dir: string, program = 'agy'): string =>
  caseSandboxProfile(dir, program) +
  '(allow file-write-data (literal "/dev/ptmx"))' +
  '(allow file-write-data (require-all (regex #"^/dev/ttys[0-9]+$") (extension "com.apple.sandbox.pty")))'

/** Whether `text` names one of the harness's files, which an agent sees only past `caseSandboxProfile`. */
export const namesHarnessFile = (text: string): boolean => new RegExp(HARNESS_NAMES).test(text)

type OmpEvent = { type?: string; message?: { role?: string; content?: unknown } }

/**
 * Throws when an assistant message or a tool result of an omp run names a harness file, which means the run could see
 * past `caseSandboxProfile`.
 */
export function assertOmpSawNoHarness(events: OmpEvent[]) {
  const leak = events.find(
    e =>
      e.type === 'message_end' &&
      (e.message?.role === 'assistant' || e.message?.role === 'toolResult') &&
      namesHarnessFile(JSON.stringify(e.message.content)),
  )
  if (leak)
    throw new IsolationError(`an omp run named a harness file: ${JSON.stringify(leak.message?.content).slice(0, 300)}`)
}

/** Throws when an omp run's tool calls or tool results reference the runner's home folder. */
export function assertOmpUsedOnlyProbe(events: Record<string, any>[]) {
  const leak = checkOmpRunnerHome(events, homedir())
  if (leak) throw new IsolationError(leak)
}

/**
 * The Claude sign-in of your own omp profile, which a run's empty `HOME` gets through its environment. Each run asks
 * again, since `omp token` refreshes a token that has expired.
 */
export async function ompClaudeToken(): Promise<{ token: string; error: string | null }> {
  const r = await exec(['omp', 'token', 'anthropic'], { cwd: tmpdir(), env: process.env })
  const token = r.stdout.trim()

  return r.code === 0 && token !== ''
    ? { token, error: null }
    : {
        token: '',
        error: `The omp agent needs a Claude sign-in in omp (run omp, then /login): ${r.stderr.slice(0, 300)}`,
      }
}
