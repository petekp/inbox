/**
 * Cross-checks the probe's `calls.jsonl` log against each host's independent event stream, so a fabricated or
 * tampered log entry stops the run as an isolation breach (exit 3). Pure and `node:`-free.
 */

const PROBE_TOOL_NAMES = new Set(['record', 'close', 'order_prs'])

function sortedNames(names: string[]): string {
  return names.toSorted().join(',')
}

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

function streamToolNames(
  agent: 'claude' | 'codex' | 'omp' | 'agy',
  probe: string,
  events: Record<string, any>[],
): string[] {
  if (agent === 'claude') {
    const prefix = `mcp__${probe}__`
    return events
      .filter(e => e.type === 'assistant' && Array.isArray(e.message?.content))
      .flatMap(e => e.message.content as Record<string, any>[])
      .filter(b => b.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(prefix))
      .map(b => String(b.name).slice(prefix.length))
  }
  if (agent === 'codex') {
    const seen = new Set<string>()
    const names: string[] = []
    for (const e of events) {
      if (e.type !== 'item.started' && e.type !== 'item.completed') continue
      const item = e.item
      if (!item || item.type !== 'mcp_tool_call' || item.server !== probe) continue
      if (!PROBE_TOOL_NAMES.has(String(item.tool))) continue
      if (typeof item.id === 'string') {
        if (seen.has(item.id)) continue
        seen.add(item.id)
      }
      names.push(String(item.tool))
    }
    return names
  }
  if (agent === 'omp') {
    const starts = events.filter(e => e.type === 'tool_execution_start')
    if (starts.length > 0) {
      const seen = new Set<string>()
      const names: string[] = []
      for (const e of starts) {
        const name = String(e.toolName ?? '')
        if (!PROBE_TOOL_NAMES.has(name)) continue
        if (typeof e.toolCallId === 'string') {
          if (seen.has(e.toolCallId)) continue
          seen.add(e.toolCallId)
        }
        names.push(name)
      }
      return names
    }
    return events
      .filter(e => e.type === 'message_end' && e.message?.role === 'assistant' && Array.isArray(e.message?.content))
      .flatMap(e => e.message.content as Record<string, any>[])
      .filter(b => b.type === 'toolCall' && PROBE_TOOL_NAMES.has(String(b.name ?? '')))
      .map(b => String(b.name))
  }
  const agyServer = `${probe}_${probe}`
  const agyPrefix = `mcp_${agyServer}_`
  const names: string[] = []
  for (const step of events) {
    const calls = Array.isArray(step.toolCalls) ? step.toolCalls : Array.isArray(step.tool_calls) ? step.tool_calls : []
    for (const call of calls as Record<string, any>[]) {
      const name = typeof call?.name === 'string' ? call.name : ''
      const args = (call?.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>
      if (name === 'call_mcp_tool' && unquote(args.ServerName) === agyServer) {
        const tool = unquote(args.ToolName)
        if (tool) names.push(tool)
      } else if (name.startsWith(agyPrefix)) {
        names.push(name.slice(agyPrefix.length))
      }
    }
  }

  return names
}

/**
 * Returns a mismatch description when `logCalls` does not match the probe tool calls reported by `agent`'s own
 * event stream (or transcript steps for `agy`), else null.
 */
export function callsStreamMismatch(
  agent: 'claude' | 'codex' | 'omp' | 'agy',
  probe: string,
  logCalls: { tool: string }[],
  events: Record<string, any>[],
): string | null {
  const logged = logCalls.map(c => c.tool)
  const observed = streamToolNames(agent, probe, events)
  if (sortedNames(logged) === sortedNames(observed)) return null

  return `${agent} calls.jsonl [${sortedNames(logged) || 'none'}] does not match host event stream [${sortedNames(observed) || 'none'}]`
}
