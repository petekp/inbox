/**
 * Pure, `node:`-free isolation helpers shared by the eval runners and unit tests under `claude plugin test`.
 */

/**
 * The files a run's folder holds for the harness, which the agent must not see. The probes of omp and agy remove the
 * state once read.
 */
const HARNESS_FILES = ['state.json', 'calls.jsonl', 'tools.json', 'final-state.json']

export const HARNESS_NAMES = HARNESS_FILES.map(f => f.replace('.', '\\.')).join('|')

/**
 * Normalizes a fixture-relative path (`files` or `bin`), or returns null when it is absolute, empty, contains NUL or
 * backslashes, or escapes upward via `..`.
 */
export function safeRelativePath(rel: string): string | null {
  if (!rel || rel.startsWith('/') || rel.includes('\0') || rel.includes('\\')) return null
  const parts: string[] = []
  for (const part of rel.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') return null
    parts.push(part)
  }

  return parts.length > 0 ? parts.join('/') : null
}

/** Whether normalized absolute path `target` equals `root` or lies strictly beneath it. */
export function isPathWithin(root: string, target: string): boolean {
  const r = root.replace(/\/+$/, '')
  const t = target.replace(/\/+$/, '')
  if (!r || !t.startsWith('/')) return false

  return t === r || t.startsWith(`${r}/`)
}

/**
 * Computes narrow Seatbelt read allows when `node` itself lives inside a denied subpath (e.g. `~/.local/bin/node`):
 * allows the exact `node` binary literal and ONLY the sibling `lib` folder beside `bin` (never the whole parent such
 * as `~/.local`). Returns empty lists when `node` lives outside every denied subpath.
 */
export function nodeAllowReadPaths(nodePaths: string[], denied: string[]): { literals: string[]; subpaths: string[] } {
  const literals: string[] = []
  const subpaths: string[] = []
  for (const np of nodePaths) {
    if (!denied.some(d => isPathWithin(d, np))) continue
    literals.push(np)
    const parts = np.replace(/\/+$/, '').split('/')
    // e.g. /Users/me/.local/bin/node -> /Users/me/.local/lib
    if (parts.length >= 4 && parts.at(-2) === 'bin') {
      const libDir = `${parts.slice(0, -2).join('/')}/lib`
      if (libDir.startsWith('/') && !denied.includes(libDir)) subpaths.push(libDir)
    }
  }

  return { literals, subpaths }
}

type SandboxOptions = {
  /** Absolute runner home directory (literal and/or realpath) to deny reading as a whole subpath. */
  runnerHome?: string
  /** Additional absolute directories to deny reading (e.g. realpaths of `CODEX_HOME`, `CLAUDE_CONFIG_DIR`). */
  extraDenySubpaths?: string[]
  /** Exact binary paths inside a denied subpath that the host CLI needs to execute (e.g. `omp`, `agy`). */
  allowReadLiterals?: string[]
  /** Narrow runtime directories inside a denied subpath (e.g. Node runtime prefix if installed under `$HOME`). */
  allowReadSubpaths?: string[]
}

const uniqueAbs = (paths: (string | undefined)[]): string[] => [
  ...new Set(
    paths.filter((p): p is string => typeof p === 'string' && p.startsWith('/')).map(p => p.replace(/\/+$/, '')),
  ),
]

/**
 * A macOS Seatbelt profile for an omp or agy run in the real case folder `own`.
 * - Writes are denied globally except inside `own` (so temp-dir bundles and sibling trials stay read-only).
 * - Sibling `inbox-agent-eval-*` folders are denied for reads and writes.
 * - The runner's home directory and any custom config directories (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, on real paths)
 *   are denied for reads as whole subpaths, with narrow literal/subpath re-allows only for the host CLI binary itself
 *   and Node's runtime when installed inside `$HOME`.
 * - `own` is re-allowed for reads/writes (Seatbelt last-match-wins), then harness files are denied except
 *   `own/state.json` (readable + unlinkable for the probe).
 */
export function buildSandboxProfile(own: string, opts: SandboxOptions = {}): string {
  const caseFolder = '/inbox-agent-eval-[^/]+'
  const files = `${caseFolder}/(${HARNESS_NAMES})$`
  const denySubpaths = uniqueAbs([opts.runnerHome, ...(opts.extraDenySubpaths ?? [])])
  const allowLiterals = uniqueAbs(opts.allowReadLiterals ?? [])
  const allowSubpaths = uniqueAbs(opts.allowReadSubpaths ?? [])
  const allowReadClauses = [
    ...allowLiterals.map(p => `(literal ${JSON.stringify(p)})`),
    ...allowSubpaths.map(p => `(subpath ${JSON.stringify(p)})`),
  ]

  return [
    '(version 1)(allow default)',
    `(deny file-write*)(allow file-write* (subpath ${JSON.stringify(own)}) (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))`,
    `(deny file-read* file-write* (regex #"${caseFolder}(/|$)"))`,
    ...(denySubpaths.length > 0
      ? [`(deny file-read-data ${denySubpaths.map(p => `(subpath ${JSON.stringify(p)})`).join(' ')})`]
      : []),
    ...(allowReadClauses.length > 0 ? [`(allow file-read-data ${allowReadClauses.join(' ')})`] : []),
    `(allow file-read* file-write* (subpath ${JSON.stringify(own)}))`,
    `(deny file-read-data (regex #"${caseFolder}/?$") (regex #"${files}"))`,
    `(allow file-read-data (literal ${JSON.stringify(`${own}/state.json`)}))`,
    `(deny file-write-unlink (regex #"${files}"))`,
    `(allow file-write-unlink (literal ${JSON.stringify(`${own}/state.json`)}))`,
  ].join('')
}

/**
 * Checks a Claude Code `init` event: requires exactly the connected `probe` server, the exact non-empty
 * `probeTools` set, and only built-in plugins, plus the one in folder `skillPlugin` when given. Returns a failure
 * description or null when isolated.
 */
export function checkClaudeInit(
  init: Record<string, any>,
  probe: string,
  probeTools: string[],
  skillPlugin: string | null = null,
): string | null {
  const servers: { name: string; status: string }[] = Array.isArray(init.mcp_servers) ? init.mcp_servers : []
  if (servers.length !== 1 || servers[0]!.name !== probe || servers[0]!.status !== 'connected')
    return `MCP servers are not just a connected ${probe}: ${JSON.stringify(servers)}`
  const tools: string[] = Array.isArray(init.tools) ? init.tools : []
  if (tools.length === 0) return 'session offered 0 tools'
  const extra = tools.filter(t => !probeTools.includes(t))
  if (extra.length > 0) return `unexpected tools: ${extra.join(', ')}`
  const missing = probeTools.filter(t => !tools.includes(t))
  if (missing.length > 0) return `missing expected probe tools: ${missing.join(', ')}`
  const plugins: { name: string; path: string }[] = Array.isArray(init.plugins) ? init.plugins : []
  if (skillPlugin !== null && !plugins.some(p => p.path === skillPlugin))
    return `the plugin in ${skillPlugin} did not load`
  const loaded = plugins.filter(p => p.path !== 'builtin' && p.path !== skillPlugin)
  if (loaded.length > 0) return `plugins loaded: ${loaded.map(p => p.name).join(', ')}`

  return null
}

/**
 * Strictly parses JSONL stdout: every non-empty line must be a JSON object. Invalid lines are returned in `invalid`
 * rather than silently dropped. Never use on `agy`'s pretty-printed single-object stdout.
 */
export function parseStrictJsonl(stdout: string): { events: Record<string, any>[]; invalid: string[] } {
  const events: Record<string, any>[] = []
  const invalid: string[] = []
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
        events.push(parsed as Record<string, any>)
      else invalid.push(line)
    } catch {
      invalid.push(line)
    }
  }

  return { events, invalid }
}

/** Whether a Codex `--json` event stream recorded a completed turn. */
export const hasCodexCompletedTurn = (events: Record<string, any>[]): boolean =>
  events.some(e => e.type === 'turn.completed')

// Mirrors the auth/quota/billing/rate-limit stop wordings in `hooks/mod/claude.ts` (cannot import directly because
// `codex/tsconfig.json` type-checks `evals/` without the `claude-code` module types) plus HTTP outage codes.
const OUTAGE_PATTERN =
  /\b(?:http|status(?:\s+code)?|error)\s*[:=]?\s*(?:401|403|429|500|502|503|504)\b|\b(?:401\s+unauthorized|403\s+forbidden|429\s+too\s+many\s+requests|502\s+bad\s+gateway|503\s+service\s+unavailable|504\s+gateway\s+timeout)\b|\bhit your\b.*\blimit\b|usage[\s_-]*limit[\s_-]*reached|rate[\s_-]*limit(?:ed|s)?|temporarily limiting requests|request rejected \(429\)|quota\s+(?:exceeded|reached|exhausted)|spend[\s_-]*cap|credit balance (?:is )?too low|account is on hold|out of (?:usage )?credits|insufficient[\s_-]*(?:credit|quota)|billing\s+(?:limit|error|disabled)|\/login\b|login expired|not logged in|(?:log|sign)\s*in\s*again|codex login|invalid[\s_-]*(?:api[\s_-]*key|auth[\s_-]*token)|token[\s_-]*expired|authentication\s+(?:failed|error|required)|overloaded_error|api\s+is\s+overloaded|\boverloaded\b/i

/** Whether an error message reflects auth, quota, rate-limit, spend-cap, or transient provider outage. */
export const isAuthOrQuotaError = (message: string | null | undefined): boolean =>
  typeof message === 'string' && OUTAGE_PATTERN.test(message)

/** Extracts a `turn.failed` or top-level `error` event from Codex `--json` output, if present. */
export function codexTurnError(events: Record<string, any>[]): { message: string; isOutage: boolean } | null {
  for (const e of events) {
    if (e.type === 'turn.failed') {
      const msg = String(e.error?.message ?? e.message ?? JSON.stringify(e.error ?? e)).slice(0, 300)
      return { message: msg, isOutage: isAuthOrQuotaError(msg) }
    }
    if (e.type === 'error' && e.message) {
      const msg = String(e.message).slice(0, 300)
      return { message: msg, isOutage: isAuthOrQuotaError(msg) }
    }
  }

  return null
}

/**
 * Checks whether an omp event stream referenced `runnerHome` in tool arguments or bash tool execution events.
 * Returns a leak description or null.
 */
export function checkOmpRunnerHome(events: Record<string, any>[], runnerHome: string): string | null {
  if (!runnerHome) return null
  for (const e of events) {
    if (e.type === 'tool_execution_start') {
      const args = JSON.stringify(e.args ?? '')
      if (args.includes(runnerHome)) return `omp tool ${String(e.toolName ?? '')} named the runner's home folder`
    }
    if (e.type === 'message_end' && (e.message?.role === 'assistant' || e.message?.role === 'toolResult')) {
      const content = e.message?.content
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'toolCall' && JSON.stringify(block.arguments ?? '').includes(runnerHome))
            return `omp tool call ${String(block.name ?? '')} named the runner's home folder`
          if (e.message?.role === 'toolResult' && JSON.stringify(block).includes(runnerHome))
            return `omp tool result referenced the runner's home folder`
        }
      }
    }
  }

  return null
}

const CLAUDE_ALIAS_PATTERNS: Record<string, RegExp> = {
  opus: /^claude-opus-/,
  sonnet: /^claude-sonnet-/,
  haiku: /^claude-haiku-/,
}

/**
 * Whether an observed Claude model id (or comma-joined `modelUsage` key list) matches the requested alias or id.
 * Returns false when `observed` is null.
 */
export function claudeModelMatches(requested: string, observed: string | null): boolean {
  if (!observed) return false
  const parts = observed
    .split(',')
    .map(p => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return false
  const pattern = CLAUDE_ALIAS_PATTERNS[requested]
  if (pattern) return parts.every(p => pattern.test(p))

  return parts.every(p => p === requested || p.startsWith(requested))
}
