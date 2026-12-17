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

/** The command Codex runs inside its `<shell> -lc` wrapper, without the quotes around it. */
function unwrapped(command: string): string {
  const inner = command.match(/^\S*\b(?:ba|z|da|k)?sh\s+-l?c\s+([\s\S]+)$/)?.[1]?.trim()
  if (inner === undefined) return command.trim()
  const isQuoted = inner.length >= 2 && /^['"]/.test(inner) && inner.endsWith(inner[0] ?? '')

  return isQuoted ? inner.slice(1, -1).trim() : inner
}

/** A shell or interpreter given no program, only flags, which runs whatever is typed into it. */
const READS_PROGRAM_FROM_INPUT =
  /^(?:\S*\/)?(?:(?:ba|z|da|k|c|tc)?sh|fish|python[\d.]*|node|bun|deno|perl|ruby|irb|php|lua|tclsh|osascript)(?:\s+-[\w-]*)*$/

/**
 * Why a Codex run's shell commands cannot all be read, or null when they can. Codex 0.178 shows each code cell as a
 * `tool_call` item named `exec`, which carries no code, and each shell command the cell runs as its own
 * `command_execution` item. `write_stdin` types into a running command with no item at all. So a command that never
 * completed may still be taking input, and a shell or interpreter started with no program ran only what was typed
 * into it, though Codex completes its item when it exits.
 */
export function codexUnreadableShell(events: Record<string, unknown>[]): string | null {
  const commandItem = (e: Record<string, unknown>): Record<string, unknown> | null => {
    const item = e.item
    const isCommand = (e.type === 'item.started' || e.type === 'item.completed') && isRecord(item)
    return isCommand && item.type === 'command_execution' ? item : null
  }
  const commands = events.map(commandItem).filter(item => item !== null)
  const unnamed = commands.find(item => typeof item.command !== 'string' || item.command.trim() === '')
  if (unnamed) return `Codex ran a shell command its events do not name: ${JSON.stringify(unnamed)}`
  const unidentified = commands.find(item => typeof item.id !== 'string' || item.id === '')
  if (unidentified) return `Codex ran a shell command its events give no id: ${JSON.stringify(unidentified)}`
  const typedInto = commands.find(item => READS_PROGRAM_FROM_INPUT.test(unwrapped(String(item.command))))
  if (typedInto)
    return `Codex started a shell that runs what is typed into it, which no event shows: ${String(typedInto.command)}`
  const completed = new Set(
    events
      .filter(e => e.type === 'item.completed')
      .flatMap(e => {
        const id = commandItem(e)?.id
        return typeof id === 'string' ? [id] : []
      }),
  )
  const open = commands.find(item => typeof item.id === 'string' && !completed.has(item.id))
  if (open) return `Codex left a shell open, so commands typed into it went unseen: ${String(open.command)}`

  return null
}
