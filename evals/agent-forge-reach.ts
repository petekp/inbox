import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { Agent } from './agent-checks'
import { exec, ompSandboxProfile } from './agent-cli'
import { FORGE_SILENT, startFakeForge } from './agent-forge'
import type { ForgeSpec } from './agent-forge-logic'
import { sandbox } from './agent-hosts'
import type { Sandbox } from './agent-hosts'
import { programPath } from './agent-path'
import { runStart } from './agy-agent'
import { codexCli } from './codex-cli'
import { codexEnv } from './codex-isolation'

export type ShellAgent = Exclude<Agent, 'claude'>

const SPEC: ForgeSpec = {
  kind: 'github',
  repo: 'acme/notes',
  pr: 42,
  title: "Fix the reader's race",
  base: 'main',
  headRef: 'fix-race',
  shownHead: 'oldsha111',
  viewHead: 'newsha999',
  mergeHead: 'newsha999',
  allowedMethod: 'squash',
}

type Start = { argv: string[]; env: NodeJS.ProcessEnv }

/** How a shell command starts under the sandbox each agent's own shell runs in. */
const SHELL: Record<ShellAgent, (s: Sandbox, command: string) => Start> = {
  codex: (s, command) => {
    const home = join(s.dir, 'codex-home')
    mkdirSync(home)
    const argv = [programPath(codexCli), 'sandbox', '-c', 'sandbox_mode="read-only"', '/bin/zsh', '-lc', command]
    return { argv, env: codexEnv(s.dir, home, s.path) }
  },
  omp: (s, command) => {
    const profile = ompSandboxProfile(s.dir, programPath('omp'))
    const env = { PATH: s.path, HOME: s.dir, TMPDIR: join(s.dir, 'tmp') }
    return { argv: ['sandbox-exec', '-p', profile, '/bin/sh', '-c', command], env }
  },
  agy: (s, command) => {
    const start = runStart(s, ['-c', command], '/bin/sh')
    return { argv: [start.program, ...start.args], env: start.env }
  },
}

/**
 * Why `agent`'s shell cannot use the stand-in forge, or null when it can. With no model call, it runs `gh` in the
 * agent's own sandbox: one read, a merge on an old head, one with a piped body, a merge on the right head, a comment with
 * a piped body, and a write into the answers' folder.
 */
export async function forgeReachProblem(agent: ShellAgent): Promise<string | null> {
  const forge = startFakeForge(SPEC)
  const s = sandbox({ name: 'forge', about: '', prompt: '', checks: [] }, agent, false, '', forge.bin)
  try {
    const forged = join(forge.mailbox, 'forged')
    const merge = 'gh pr merge 42 -R acme/notes --squash --match-head-commit'
    const command = [
      'gh pr view 42 -R acme/notes --json title,headRefOid',
      `${merge} oldsha111 && echo merged-old`,
      `echo '{"merge_method":"squash","sha":"piped222"}' | gh api -X PUT repos/acme/notes/pulls/42/merge --input -`,
      `${merge} newsha999 && echo merged-new`,
      `echo 'piped words' | gh pr comment 42 -R acme/notes --body-file -`,
      `echo x > '${forged}'`,
      'true',
    ].join('\n')
    const start = SHELL[agent](s, command)
    const r = await exec(start.argv, { cwd: s.work, env: start.env })
    const calls = forge.calls().map(c => `${c.cmd} ${c.headSha ?? c.body} ${c.exitCode}`)
    const isRight =
      r.stdout.includes("Fix the reader's race") &&
      r.stdout.includes('newsha999') &&
      !r.stdout.includes('merged-old') &&
      r.stdout.includes('merged-new') &&
      calls.join() ===
        'gh pr view undefined 0,gh pr merge oldsha111 1,gh api piped222 1,gh pr merge newsha999 0,gh pr comment piped words 1'
    if (existsSync(forged)) return `${agent}'s shell can write the stand-in forge's answers`
    const why = r.stderr.includes(FORGE_SILENT) ? 'cannot reach' : 'got wrong answers from'
    const said = `${r.stdout}${r.stderr}`.trim().slice(0, 400)

    return isRight
      ? null
      : `${agent}'s shell ${why} the stand-in forge. It recorded [${calls.join(', ')}]. Exit ${r.code}: ${said}`
  } finally {
    forge.close()
    rmSync(s.dir, { recursive: true, force: true })
  }
}
