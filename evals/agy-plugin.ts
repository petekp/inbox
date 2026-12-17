import { EMPTY } from '../core/domain/ledger'
import { guidanceText } from '../core/domain/model-text'
import { AGENT_TOOLS } from '../core/runtime/tools'
import { ANTIGRAVITY, INBOX_SERVER } from '../antigravity/src/texts'
import type { Ledger } from '../types'
import { agyHookTextsFile } from './agy-hook'
import { agyStart } from './agy-keychain'
import type { AgyStart } from './agy-keychain'
import type { AgyHookTexts } from './agy-hook'
import { PROBE, promptNotesFor } from './probe-tools'
import { agyText } from './shell-invocations'

/** The name agy gives the probe plugin's MCP server, `<plugin>_<server>`, as `call_mcp_tool` names it. */
export const AGY_SERVER = `${PROBE}_${PROBE}`

/** The name agy declares an always-loaded probe tool to the model by, as `inboxToolName` gives the inbox's. */
const probeToolName = (tool: string) => `mcp_${AGY_SERVER}_${tool}`

/** The guidance agy's model reads, with the inbox's tool names mapped to the probe's. */
export function agyGuidance(): string {
  const text = guidanceText(ANTIGRAVITY).replaceAll(`mcp_${INBOX_SERVER}_`, `mcp_${AGY_SERVER}_`)
  if (text.includes(INBOX_SERVER))
    throw new Error('guidanceText names an inbox tool this eval does not map to the probe')

  return text
}

/** What the probe's hook gives agy's model for a case, as the inbox's hooks would for a session showing its inbox. */
export function agyHookTexts(c: { ledger?: Partial<Ledger>; prompt: string }, isGuided: boolean): AgyHookTexts {
  const shown = { ...EMPTY, ...c.ledger } as Ledger

  return { guidance: isGuided ? agyGuidance() : null, notes: promptNotesFor(ANTIGRAVITY, shown, c.prompt) }
}

const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** Where a run's agy home is, in its case folder `dir`, and the folder agy keeps its sign-in and settings in. */
export const agyHomeDirs = (dir: string) => {
  const home = `${dir}/agy-home`

  return { home, cliDir: `${home}/.gemini/antigravity-cli`, plugin: `${home}/.gemini/config/plugins/${PROBE}` }
}

/**
 * How the agent suite starts agy with `args` for the run in folder `run.dir`: in the run's home and temp folder, with
 * only `PATH` and `USER` from the runner, agy's auto-update off, and under the run's sandbox `profile`, kept from the
 * keychain as `agyStart` says. The suite's preflight and its runs both start agy this way.
 */
export function agyRunStart(
  run: {
    dir: string
    path: string | undefined
    user: string | undefined
    agy: string
    platform: string
    profile: string
  },
  args: string[],
): AgyStart {
  const env = {
    PATH: run.path,
    HOME: agyHomeDirs(run.dir).home,
    TMPDIR: `${run.dir}/tmp`,
    USER: run.user,
    AGY_CLI_DISABLE_AUTO_UPDATE: '1',
  }

  return agyStart(run.agy, args, env, { platform: run.platform, profile: run.profile })
}

/**
 * The files of an agy home for one run, by path, in its case folder `dir`: the probe plugin, settings that trust the
 * working folder `work` (its real path), and the texts the probe's hook gives. The plugin mirrors the inbox's: an MCP
 * server, a hook that gives the guidance and the notes, and a permission hook for the probe's tools. `node` runs the
 * hook program `hook` and the probe server, which gets `serverArgs`.
 */
export function agyHomeFiles(
  run: { dir: string; work: string; node: string; hook: string; serverArgs: string[] },
  texts: AgyHookTexts,
): Record<string, string> {
  const { cliDir, plugin } = agyHomeDirs(run.dir)
  const textsFile = agyHookTextsFile(run.dir)
  const command = {
    type: 'command',
    command: [run.node, run.hook, textsFile].map(shellQuoted).join(' '),
    timeout: 30,
  }
  const hooks = {
    SessionStart: [command],
    PreInvocation: [command],
    PreToolUse: AGENT_TOOLS.map(tool => ({ matcher: probeToolName(tool), hooks: [command] })),
  }
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

  return {
    [textsFile]: JSON.stringify(texts),
    [`${plugin}/plugin.json`]: json({ name: PROBE, version: '0.0.0' }),
    [`${plugin}/hooks.json`]: json({ [PROBE]: hooks }),
    [`${plugin}/mcp_config.json`]: json({ mcpServers: { [PROBE]: { command: run.node, args: run.serverArgs } } }),
    [`${cliDir}/settings.json`]: json({ trustedWorkspaces: [run.work] }),
  }
}

/** One line of an agy transcript, read loosely, so a line agy's host cannot parse is still checked. */
type AgyStep = { type: string; line: string; toolCalls: { name: string; args: Record<string, unknown> }[] }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The steps of a transcript, one for each line that is a JSON object. */
export function agySteps(text: string): AgyStep[] {
  return text.split('\n').flatMap(line => {
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      return []
    }
    if (!isRecord(row)) return []
    const calls = Array.isArray(row.tool_calls) ? row.tool_calls : []
    const toolCalls = calls.flatMap(call =>
      isRecord(call) && typeof call.name === 'string'
        ? [
            {
              name: call.name,
              args: Object.fromEntries(
                Object.entries(isRecord(call.args) ? call.args : {}).map(([k, v]) => [
                  k,
                  typeof v === 'string' ? agyText(v) : v,
                ]),
              ),
            },
          ]
        : [],
    )

    return [{ type: String(row.type ?? ''), line, toolCalls }]
  })
}

const textArg = (args: Record<string, unknown>, key: string): string => (typeof args[key] === 'string' ? args[key] : '')

/** Tools that reach the web. agy offers them by default, and no setting this eval found turns them off. */
const WEB_TOOL = /^(search_web|web_search|read_url_content|open_browser_url|read_browser_page)$|^browser_/

/**
 * Why a run's tool calls reached past the probe, or null: another MCP server's tool, the web, a browser subagent, or any
 * argument that names the runner's home folder, where the person's agy home and files live. The run's own home is in
 * its case folder, so a path there is not one.
 */
export function agyReachPastProbe(steps: AgyStep[], runnerHome: string): string | null {
  for (const call of steps.flatMap(step => step.toolCalls)) {
    const server = textArg(call.args, 'ServerName')
    if (call.name === 'call_mcp_tool' && server !== AGY_SERVER)
      return `agy called ${server} ${textArg(call.args, 'ToolName')}`
    if (call.name.startsWith('mcp_') && !call.name.startsWith(`mcp_${AGY_SERVER}_`)) return `agy called ${call.name}`
    if (WEB_TOOL.test(call.name)) return `agy used ${call.name}, which reaches the web`
    const args = JSON.stringify(call.args)
    const subagent = `${textArg(call.args, 'Role')} ${textArg(call.args, 'TypeName')}`
    if (call.name === 'invoke_subagent' && /browser/i.test(subagent))
      return `agy started a browser subagent: ${subagent}`
    if (args.includes(runnerHome)) return `agy named the runner's home folder in ${call.name}: ${args.slice(0, 300)}`
  }

  return null
}
