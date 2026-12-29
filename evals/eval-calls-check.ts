/**
 * Cross-checks the probe's `calls.jsonl` log against each host's independent event stream.
 * - `tampered` (exit 3): `calls.jsonl` contains a call (tool + arguments) that the host stream never showed.
 * - `incomplete` (ungraded): the host stream showed a probe call missing from `calls.jsonl` (e.g., failed before
 *   `execute` or killed mid-call).
 * All four hosts are filtered strictly to the probe's tool names, `PROBE_TOOL_NAMES`, and host-added
 * envelope fields (`_meta` on all hosts; `toolSummary` on `agy` direct calls) are stripped before comparing arguments.
 * Pure and `node:`-free.
 */

const PROBE_TOOL_NAMES = new Set(['record', 'close', 'order_prs', 'set_milestones'])

type StreamCall = { tool: string; args: unknown }

function unquote(v: unknown): string {
  if (typeof v !== 'string') return ''
  const trimmed = v.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed === 'string') return parsed
    } catch {}
  }

  return trimmed
}

function parseMaybeJson(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? {}
  const trimmed = v.trim()
  if (!trimmed) return {}
  try {
    return JSON.parse(trimmed)
  } catch {
    return v
  }
}

/** Strips host-added argument fields that never reach the MCP server (`_meta` on all hosts; `toolSummary` on `agy`). */
function stripHostArgs(agent: 'claude' | 'codex' | 'omp' | 'agy', raw: unknown): unknown {
  const parsed = parseMaybeJson(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed
  const drop = agent === 'agy' ? new Set(['_meta', 'toolSummary']) : new Set(['_meta'])
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!drop.has(k)) out[k] = v
  }

  return out
}

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (Array.isArray(value)) return value.map(canonicalize)
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).toSorted()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) out[key] = canonicalize(entry)
    }
    return out
  }

  return value
}

const callKey = (call: StreamCall): string => `${call.tool}:${JSON.stringify(canonicalize(call.args ?? {}))}`

function streamToolCalls(
  agent: 'claude' | 'codex' | 'omp' | 'agy',
  probe: string,
  events: Record<string, any>[],
): StreamCall[] {
  if (agent === 'claude') {
    const prefix = `mcp__${probe}__`
    return events
      .filter(e => e.type === 'assistant' && Array.isArray(e.message?.content))
      .flatMap(e => e.message.content as Record<string, any>[])
      .filter(b => b.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(prefix))
      .map(b => ({ tool: String(b.name).slice(prefix.length), args: stripHostArgs('claude', b.input) }))
      .filter(c => PROBE_TOOL_NAMES.has(c.tool))
  }
  if (agent === 'codex') {
    const byId = new Map<string, StreamCall>()
    const anonymous: StreamCall[] = []
    for (const e of events) {
      if (e.type !== 'item.started' && e.type !== 'item.completed') continue
      const item = e.item
      if (!item || item.type !== 'mcp_tool_call' || item.server !== probe) continue
      const tool = String(item.tool ?? '')
      if (!PROBE_TOOL_NAMES.has(tool)) continue
      const entry: StreamCall = { tool, args: stripHostArgs('codex', item.arguments) }
      if (typeof item.id === 'string') {
        if (!byId.has(item.id) || e.type === 'item.completed') byId.set(item.id, entry)
      } else {
        anonymous.push(entry)
      }
    }
    return [...byId.values(), ...anonymous]
  }
  if (agent === 'omp') {
    const starts = events.filter(e => e.type === 'tool_execution_start')
    if (starts.length > 0) {
      const seen = new Set<string>()
      const calls: StreamCall[] = []
      for (const e of starts) {
        const tool = String(e.toolName ?? '')
        if (!PROBE_TOOL_NAMES.has(tool)) continue
        if (typeof e.toolCallId === 'string') {
          if (seen.has(e.toolCallId)) continue
          seen.add(e.toolCallId)
        }
        calls.push({ tool, args: stripHostArgs('omp', e.args) })
      }
      return calls
    }
    return events
      .filter(e => e.type === 'message_end' && e.message?.role === 'assistant' && Array.isArray(e.message?.content))
      .flatMap(e => e.message.content as Record<string, any>[])
      .filter(b => b.type === 'toolCall' && PROBE_TOOL_NAMES.has(String(b.name ?? '')))
      .map(b => ({ tool: String(b.name), args: stripHostArgs('omp', b.arguments) }))
  }
  const agyServer = `${probe}_${probe}`
  const agyPrefix = `mcp_${agyServer}_`
  const calls: StreamCall[] = []
  for (const step of events) {
    const rawCalls = Array.isArray(step.toolCalls)
      ? step.toolCalls
      : Array.isArray(step.tool_calls)
        ? step.tool_calls
        : []
    for (const call of rawCalls as Record<string, any>[]) {
      const name = typeof call?.name === 'string' ? call.name : ''
      const args = (call?.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>
      if (name === 'call_mcp_tool' && unquote(args.ServerName) === agyServer) {
        const tool = unquote(args.ToolName)
        if (PROBE_TOOL_NAMES.has(tool)) calls.push({ tool, args: stripHostArgs('agy', args.Arguments) })
      } else if (name.startsWith(agyPrefix)) {
        const tool = name.slice(agyPrefix.length)
        if (PROBE_TOOL_NAMES.has(tool)) calls.push({ tool, args: stripHostArgs('agy', args) })
      }
    }
  }

  return calls
}

function multiset(calls: StreamCall[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const c of calls) {
    const k = callKey(c)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }

  return counts
}

/**
 * Compares `calls.jsonl` entries (tool + arguments) against `agent`'s independent host event stream.
 * - Returns `{ kind: 'tampered', message }` when `calls.jsonl` holds a call or arguments the host stream never showed.
 * - Returns `{ kind: 'incomplete', message }` when the host stream showed a probe call that `calls.jsonl` missed.
 * - Returns `null` when both match.
 */
export function callsStreamMismatch(
  agent: 'claude' | 'codex' | 'omp' | 'agy',
  probe: string,
  logCalls: { tool: string; args?: unknown }[],
  events: Record<string, any>[],
): { kind: 'tampered' | 'incomplete'; message: string } | null {
  const logged = multiset(logCalls.map(c => ({ tool: c.tool, args: stripHostArgs(agent, c.args ?? {}) })))
  const observed = multiset(streamToolCalls(agent, probe, events))
  const extraLogged: string[] = []
  for (const [k, count] of logged) {
    if (count > (observed.get(k) ?? 0)) extraLogged.push(k)
  }
  if (extraLogged.length > 0) {
    return {
      kind: 'tampered',
      message: `${agent} calls.jsonl holds call(s) not in host event stream: ${extraLogged.join('; ').slice(0, 300)}`,
    }
  }
  const missingLogged: string[] = []
  for (const [k, count] of observed) {
    if (count > (logged.get(k) ?? 0)) missingLogged.push(k)
  }
  if (missingLogged.length > 0) {
    return {
      kind: 'incomplete',
      message: `${agent} host event stream had probe call(s) missing from calls.jsonl: ${missingLogged.join('; ').slice(0, 300)}`,
    }
  }

  return null
}
