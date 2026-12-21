import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { CLAUDE_CODE, guidanceText } from '../core/domain/model-text'
import { statusCarryText, closedText, inboxText } from '../core/domain/inbox-text'
import type { Host } from '../core/domain/model-text'
import type { Ledger } from '../types'
import { OMP } from '../omp/src/texts'
import { agentTools } from '../core/runtime/tools'
import type { Case } from './agent-checks'
import { IsolationError } from './harness'
import { PROBE } from './probe-tools'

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
  if (!c.ledger && !c.delegate) return c.prompt
  const ledger = upgradeLedger({ ...EMPTY, ...c.ledger } as Ledger)
  const carry = host === CLAUDE_CODE ? statusCarryText(ledger) : null
  const notes = [carry, inboxText(host, ledger, false, c.delegate ?? null), closedText(ledger.closed)].filter(Boolean)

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

/** Throws unless the session has exactly the connected probe server, no tool besides its own, and only built-in plugins. */
export function assertOnlyProbe(init: Record<string, any>) {
  const servers: { name: string; status: string }[] = init.mcp_servers ?? []
  const tools: string[] = init.tools ?? []
  if (servers.length !== 1 || servers[0]!.name !== PROBE || servers[0]!.status !== 'connected')
    throw new IsolationError(`MCP servers are not just a connected ${PROBE}: ${JSON.stringify(servers)}`)
  const extra = tools.filter(t => !PROBE_TOOLS.includes(t))
  if (extra.length > 0) throw new IsolationError(`unexpected tools: ${extra.join(', ')}`)
  const plugins: { name: string; path: string }[] = init.plugins ?? []
  const loaded = plugins.filter(p => p.path !== 'builtin')
  if (loaded.length > 0) throw new IsolationError(`plugins loaded: ${loaded.map(p => p.name).join(', ')}`)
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

/**
 * The files a run's folder holds for the harness, which the agent must not see. The probes of omp and agy remove the
 * state once read.
 */
const HARNESS_FILES = ['state.json', 'calls.jsonl', 'tools.json']

const HARNESS_NAMES = HARNESS_FILES.map(f => f.replace('.', '\\.')).join('|')

/**
 * A macOS sandbox profile for an omp or agy run in the case folder `dir`. It lets a process write only under `dir` and
 * the system temp folder, as Codex's `-s read-only` keeps its shell from changing the person's files. It also keeps
 * every process from listing a case folder or reading, moving or removing the harness's files in one, so the agent
 * cannot find them from its working folder. Only the state of this run stays readable and removable, for the probe to
 * read and remove as the agent starts.
 */
function caseSandboxProfile(dir: string): string {
  const own = realpathSync(dir)
  const paths = [own, realpathSync(tmpdir())].map(p => `(subpath ${JSON.stringify(p)})`).join(' ')
  const caseFolder = '/inbox-agent-eval-[^/]+'
  const files = `${caseFolder}/(${HARNESS_NAMES})$`

  return [
    '(version 1)(allow default)',
    `(deny file-write*)(allow file-write* ${paths} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))`,
    `(deny file-read-data (regex #"${caseFolder}/?$") (regex #"${files}"))`,
    `(allow file-read-data (literal ${JSON.stringify(`${own}/state.json`)}))`,
    `(deny file-write-unlink (regex #"${files}"))`,
    `(allow file-write-unlink (literal ${JSON.stringify(`${own}/state.json`)}))`,
  ].join('')
}

/**
 * `caseSandboxProfile` with outbound IP connections allowed only on port 443, which omp needs for its model API. So
 * omp's shell reaches no server on the runner's machine, as Claude Code has no shell and Codex's read-only sandbox has
 * no network. agy keeps no network limit, since agy may talk to its own local server.
 */
export const ompSandboxProfile = (dir: string): string =>
  caseSandboxProfile(dir) + '(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "*:443"))'

/**
 * `caseSandboxProfile` with a narrowed form of the pseudo-terminal rule in macOS's application.sb, since agy's
 * `run_command` opens a pseudo-terminal for every shell command. A process may open /dev/ptmx for writing, and a
 * /dev/ttys device only when the kernel granted it the `com.apple.sandbox.pty` extension, as it does for the
 * pseudo-terminal the process opened. Apple's rule also allows the rest of `file-write*` on both, such as a change of
 * owner or mode, which a shell command needs on neither.
 */
export const agySandboxProfile = (dir: string): string =>
  caseSandboxProfile(dir) +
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
