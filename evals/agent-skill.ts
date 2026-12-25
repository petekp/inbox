import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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

  return realpathSync(plugin)
}
