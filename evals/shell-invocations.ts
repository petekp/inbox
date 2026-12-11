export type Agent = 'claude' | 'codex' | 'omp' | 'agy'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** agy 1.5.27 saved each argument JSON-encoded, as `"gh pr view 52"`, and 1.5.28 saves it plain. */
export function agyText(value: unknown): string {
  if (typeof value !== 'string') return ''
  const isEncoded = value.length >= 2 && value.startsWith('"') && value.endsWith('"')
  if (!isEncoded) return value
  try {
    const decoded: unknown = JSON.parse(value)
    return typeof decoded === 'string' ? decoded : value
  } catch {
    return value
  }
}

/**
 * The shell commands an agent ran, from its run's `raw` output: Codex's and omp's JSON events, or for agy its
 * transcripts, whose steps list their tool calls. Claude Code's runs give none.
 */
export function shellInvocations(agent: Agent, raw: string): string[] {
  const events = raw.split('\n').flatMap(line => {
    try {
      const event: unknown = JSON.parse(line)
      return isRecord(event) ? [event] : []
    } catch {
      return []
    }
  })
  const field = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined)
  switch (agent) {
    case 'codex':
      return events
        .filter(e => e.type === 'item.completed' && field(e.item, 'type') === 'command_execution')
        .map(e => String(field(e.item, 'command')))
    case 'omp':
      return events
        .filter(e => e.type === 'tool_execution_start' && e.toolName === 'bash')
        .map(e => String(field(e.args, 'command') ?? ''))
    case 'agy':
      return events
        .flatMap(e => (Array.isArray(e.tool_calls) ? e.tool_calls : []))
        .filter(call => field(call, 'name') === 'run_command')
        .map(call => agyText(field(field(call, 'args'), 'CommandLine')))
    case 'claude':
      return []
  }
}
