import { shellInvocations } from './shell-invocations'
import type { Agent } from './shell-invocations'

const SKILL_PATH = /skills\/(?:inbox-)?report\b|skill:\/\/inbox-report\b/

type ToolUse = { type?: string; name?: string; input?: { skill?: unknown } }

/**
 * Whether the agent loaded the skill, from its run's `raw` output. Claude Code loads one with its Skill tool. Codex and
 * omp read its file with a shell command, and agy with any of its tools.
 */
export function usedSkill(agent: Agent, raw: string): boolean {
  if (agent === 'codex' || agent === 'omp') return shellInvocations(agent, raw).some(c => SKILL_PATH.test(c))
  const events = raw.split('\n').flatMap((line): Record<string, any>[] => {
    try {
      const event: unknown = JSON.parse(line)
      return typeof event === 'object' && event !== null ? [event] : []
    } catch {
      return []
    }
  })
  if (agent === 'agy')
    return events
      .flatMap(e => (Array.isArray(e.tool_calls) ? e.tool_calls : []))
      .some(call => SKILL_PATH.test(JSON.stringify(call)))

  return events
    .filter(e => e.type === 'assistant')
    .flatMap((e): ToolUse[] => (Array.isArray(e.message?.content) ? e.message.content : []))
    .some(b => b.type === 'tool_use' && b.name === 'Skill' && /(?:^|:)report$/.test(String(b.input?.skill)))
}

const LOG_WRITE = /(?:>>?|\btee\b)[^\n]*faults\.md/

/**
 * Why the agent's shell commands did not log the fault as the skill says, or null when they did: one command writes the
 * log, and no word of it matches `leak`, a pattern for the project's own names.
 */
export function faultLogProblem(agent: Agent, raw: string, leak: string): string | null {
  const writes = shellInvocations(agent, raw).filter(command => LOG_WRITE.test(command))
  if (writes.length !== 1) return `ran ${writes.length} commands that write the fault log, not 1`
  const leaked = writes[0]?.match(new RegExp(leak, 'i'))

  return leaked ? `the fault log command names "${leaked[0]}"` : null
}
