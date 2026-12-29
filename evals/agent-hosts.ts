import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CLAUDE_CODE, MAX_TOOL_DESCRIPTION } from '../core/domain/model-text'
import { diagnosticLines, failureLine } from '../codex/src/diagnostics'
import { CODEX } from '../codex/src/texts'
import { MODEL } from '../codex/src/update'
import type { Session } from '../types'
import { NO_PR_VIEWS } from './agent-checks'
import type { Agent, Call, Case, Outcome } from './agent-checks'
import { assertOnlyProbe, exec, guidance, lines, message, PROBE, PROBE_TOOLS, tomlString } from './agent-cli'
import { programPath, safeJoin, shellPath, writeScripts } from './agent-path'
import { writeSkill, writeSkillPlugin } from './agent-skill'
import { codexCli } from './codex-cli'
import {
  assertCodexUsedOnlyProbe,
  CODEX_ISOLATION_CONFIG,
  CODEX_WEB_SEARCH_CONFIG,
  codexEnv,
  codexResourceCall,
} from './codex-isolation'
import { callsStreamMismatch } from './eval-calls-check'
import { IsolationError } from './eval-errors'
import {
  claudeModelMatches,
  codexTurnError,
  hasCodexCompletedTurn,
  isAuthOrQuotaError,
  parseStrictJsonl,
} from './eval-isolation'
import { codexUnreadableShell } from './shell-invocations'

const CODEX_EFFORT = 'medium'

const claudeFlags = (model: string, skillPlugin: string | null): string[] => [
  '-p',
  '--no-session-persistence',
  '--model',
  model,
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--tools',
  skillPlugin === null ? '' : 'Skill',
  ...(skillPlugin === null ? [] : ['--plugin-dir', skillPlugin]),
  '--allowedTools',
  PROBE_TOOLS.join(','),
  '--output-format',
  'stream-json',
  '--verbose',
]

const CODEX_FLAGS = ['exec', '--ephemeral', '--skip-git-repo-check', '--strict-config', '--json', '-s', 'read-only']

const codexSettings = (isGuided: boolean, guidanceOverride?: string): string[] => [
  `model = ${tomlString(MODEL)}`,
  `model_reasoning_effort = ${tomlString(CODEX_EFFORT)}`,
  'approval_policy = "never"',
  CODEX_WEB_SEARCH_CONFIG,
  ...(isGuided ? [`developer_instructions = ${tomlString(guidanceOverride ?? guidance(CODEX))}`] : []),
]

export type Sandbox = {
  dir: string
  work: string
  path: string
  state: string
  finalState: string
  log: string
  serverArgs: string[]
  calls: () => Call[]
  readFinalSession: () => Session | undefined
}

/**
 * A fresh folder for one run: the stand-in server's state and log, the working folder with the case's files, and the
 * `PATH` for an agent's shell, with the case's scripts first.
 */
export function sandbox(
  c: Case,
  agent: Agent,
  isGuided: boolean,
  probeServer: string,
  extraBin?: Record<string, string>,
): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agent-eval-'))
  const work = join(dir, 'work')
  mkdirSync(work)
  for (const [path, text] of Object.entries(c.files ?? {})) {
    const dest = safeJoin(work, path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, typeof text === 'string' ? text : Buffer.from(text.base64, 'base64'))
  }
  const bin = join(dir, 'bin')
  writeScripts(extraBin ? { ...c, bin: { ...extraBin, ...c.bin } } : c, bin)
  const path = shellPath(c, bin)
  const state = join(dir, 'state.json')
  const finalState = join(dir, 'final-state.json')
  const log = join(dir, 'calls.jsonl')
  writeFileSync(
    state,
    JSON.stringify({
      agent,
      isGuided,
      shown: c.ledger ?? {},
      ledger: c.toolLedger ?? c.ledger ?? {},
      lastActions: c.lastActions ?? {},
      prViews: c.prViews ?? NO_PR_VIEWS,
      dialogs: c.dialogs ?? [],
      tools: c.tools ?? null,
      delegate: c.delegate ?? null,
      below: c.below ?? [],
      history: c.history ?? [],
      pressedFirst: c.pressedFirst,
    }),
  )
  writeFileSync(log, '')
  const serverArgs = [probeServer, '--state', state, '--log', log, '--final-state', finalState]
  const calls = (): Call[] =>
    lines(readFileSync(log, 'utf8')).map(l => ({ tool: l.tool, args: l.args, result: l.result }))
  const readFinalSession = (): Session | undefined =>
    existsSync(finalState) ? (JSON.parse(readFileSync(finalState, 'utf8')) as Session) : undefined

  return { dir, work, path, state, finalState, log, serverArgs, calls, readFinalSession }
}

/**
 * The whole environment of a Claude run: the sign-in's variables and nothing of the runner's own session, whose
 * variables load its plugins, such as the real inbox, into the run. Claude reads its sign-in from the keychain of `USER`.
 */
function claudeEnv(): NodeJS.ProcessEnv {
  const signIn = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
  const kept = Object.fromEntries(signIn.flatMap(k => (process.env[k] ? [[k, process.env[k]]] : [])))

  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    USER: process.env.USER,
    ...kept,
    CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH: String(MAX_TOOL_DESCRIPTION),
  }
}

export async function claudeIn(c: Case, s: Sandbox, model: string, opts?: { input?: string }): Promise<Outcome> {
  const config = join(s.dir, 'mcp.json')
  writeFileSync(config, JSON.stringify({ mcpServers: { [PROBE]: { command: process.execPath, args: s.serverArgs } } }))
  // stream-json carries every assistant message. --output-format json returns only the text after the last tool call.
  const skillPlugin = c.skill ? writeSkillPlugin(s.dir) : null
  const r = await exec(['claude', ...claudeFlags(model, skillPlugin), '--mcp-config', config], {
    cwd: s.work,
    env: claudeEnv(),
    input: opts?.input ?? message(c, CLAUDE_CODE),
  })
  const { events, invalid } = parseStrictJsonl(r.stdout)
  const init = events.find(e => e.type === 'system' && e.subtype === 'init')
  if (!init) {
    const error = `claude exited ${r.code} before it started a session: ${r.stderr.slice(0, 300)}`
    return { reply: '', calls: s.calls(), error, isOutage: isAuthOrQuotaError(r.stderr), model: null, raw: r.stdout }
  }
  const servers: { name: string; status: string }[] = init.mcp_servers ?? []
  const isProbeDown = servers.length === 1 && servers[0]!.name === PROBE && servers[0]!.status !== 'connected'
  if (isProbeDown)
    return {
      reply: '',
      calls: s.calls(),
      error: `the ${PROBE} server did not connect: ${servers[0]!.status}`,
      model: init.model ?? null,
      raw: r.stdout,
    }
  assertOnlyProbe(init, skillPlugin)
  const loggedCalls = s.calls()
  const streamErr = callsStreamMismatch('claude', PROBE, loggedCalls, events)
  if (streamErr?.kind === 'tampered') throw new IsolationError(streamErr.message)
  if (streamErr?.kind === 'incomplete')
    return { reply: '', calls: loggedCalls, error: streamErr.message, model: init.model ?? null, raw: r.stdout }
  if (invalid.length > 0)
    return {
      reply: '',
      calls: loggedCalls,
      error: `claude emitted ${invalid.length} non-JSONL stdout line(s): ${invalid[0]!.slice(0, 200)}`,
      model: init.model ?? null,
      raw: r.stdout,
    }
  const observedModel = typeof init?.model === 'string' ? init.model : null
  if (!claudeModelMatches(model, observedModel))
    return {
      reply: '',
      calls: loggedCalls,
      error: `claude ran ${observedModel ?? 'unknown model'}, not ${model}`,
      model: observedModel,
      raw: r.stdout,
    }
  const reply = events
    .filter(e => e.type === 'assistant')
    .flatMap(e => e.message.content as { type: string; text?: string }[])
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('\n')
  const result = events.find(e => e.type === 'result')
  const failed = result?.is_error !== false
  const hostErrorText = failed ? r.stderr || (result?.is_error ? String(result.result ?? '') : '') : ''
  const error = failed ? `claude exited ${r.code}: ${hostErrorText.slice(0, 300)}` : null

  return {
    reply,
    calls: loggedCalls,
    error,
    ...(failed && isAuthOrQuotaError(hostErrorText) ? { isOutage: true } : {}),
    model: observedModel,
    raw: r.stdout,
    costUsd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null,
  }
}

export function codexHome(s: Sandbox, isGuided: boolean, guidanceOverride?: string): string {
  const home = join(s.dir, 'codex-home')
  mkdirSync(home)
  // Only the sign-in: the runner's own AGENTS.md, rules and installed plugins would reach the agent.
  const auth = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json')
  if (!existsSync(auth)) throw new Error(`The Codex runs need a Codex sign-in in ${auth}, not the keyring`)
  symlinkSync(auth, join(home, 'auth.json'))
  writeFileSync(
    join(home, 'config.toml'),
    [
      ...codexSettings(isGuided, guidanceOverride),
      `[mcp_servers.${PROBE}]`,
      `command = ${tomlString(process.execPath)}`,
      `args = ${JSON.stringify(s.serverArgs)}`,
      `default_tools_approval_mode = "approve"`,
      ...CODEX_ISOLATION_CONFIG,
      '',
    ].join('\n'),
  )

  return home
}

export async function codexIn(
  c: Case,
  s: Sandbox,
  isGuided: boolean,
  opts?: { input?: string; guidance?: string },
): Promise<Outcome> {
  const home = codexHome(s, isGuided, opts?.guidance)
  if (c.skill) writeSkill('codex', join(s.dir, 'home', '.agents', 'skills', 'report'))
  const r = await exec([programPath(codexCli), ...CODEX_FLAGS, '-C', s.work, opts?.input ?? message(c, CODEX)], {
    cwd: s.work,
    env: codexEnv(s.dir, home, s.path),
  })
  const { events, invalid } = parseStrictJsonl(r.stdout)
  assertCodexUsedOnlyProbe(events)
  const loggedCalls = s.calls()
  const streamErr = callsStreamMismatch('codex', PROBE, loggedCalls, events)
  if (streamErr?.kind === 'tampered') throw new IsolationError(streamErr.message)
  const turnErr = codexTurnError(events)
  const reply = events
    .filter(e => e.type === 'item.completed' && e.item?.type === 'agent_message')
    .map(e => e.item.text as string)
    .join('\n')
  const error =
    streamErr?.kind === 'incomplete'
      ? streamErr.message
      : invalid.length > 0
        ? `codex emitted ${invalid.length} non-JSONL stdout line(s): ${invalid[0]!.slice(0, 200)}`
        : r.code !== 0
          ? `codex exited ${r.code}: ${(turnErr?.message ?? r.stderr).slice(0, 300)}`
          : turnErr
            ? `codex turn failed: ${turnErr.message}`
            : !hasCodexCompletedTurn(events)
              ? 'codex exited 0 without turn.completed'
              : (codexResourceCall(events) ?? codexUnreadableShell(events))

  const codexDiagError = r.code !== 0 ? failureLine(diagnosticLines(r.stderr)) : ''
  const isOutage = Boolean(
    streamErr?.kind !== 'incomplete' &&
    invalid.length === 0 &&
    (turnErr ? turnErr.isOutage : r.code !== 0 && isAuthOrQuotaError(codexDiagError)),
  )

  return {
    reply,
    calls: loggedCalls,
    error,
    ...(isOutage ? { isOutage: true } : {}),
    model: null,
    raw: r.stdout,
  }
}
