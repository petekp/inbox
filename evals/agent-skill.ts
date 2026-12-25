import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { shellInvocations } from './shell-invocations'
import type { Agent } from './shell-invocations'

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()

/** Each agent's shipped copy of the skill for faults in Inbox, by path in the repo. */
const SKILL_FILES: Record<Agent, string> = {
  claude: 'skills/report/SKILL.md',
  codex: 'codex/plugin/skills/report/SKILL.md',
  omp: 'omp/skills/inbox-report/SKILL.md',
  agy: 'antigravity/skills/report/SKILL.md',
}

export const skillText = (agent: Agent): string => readFileSync(join(ROOT, SKILL_FILES[agent]), 'utf8')

/** Writes the agent's shipped skill to `folder`, which is named as the skill is on that agent. */
export function writeSkill(agent: Agent, folder: string): void {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), skillText(agent))
}

/** A Claude Code plugin in `dir` that holds only the skill, named as the real one so the skill reads `inbox:report`. */
export function writeSkillPlugin(dir: string): string {
  const plugin = join(dir, 'skill-plugin')
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'inbox', version: '0.0.0' }))
  writeSkill('claude', join(plugin, 'skills', 'report'))

  return plugin
}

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
