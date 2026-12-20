import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { INBOX_SERVER } from '../antigravity/src/texts'
import { AGY_SERVER, agyHookAnswer } from '../evals/agy-hook'
import { agyStart, keychainReach, NO_KEYCHAIN_RULE } from '../evals/agy-keychain'
import { agyGuidance, agyHomeFiles, agyReachPastProbe, agyRunStart, agySteps } from '../evals/agy-plugin'
import { shellInvocations } from '../evals/shell-invocations'

const texts = { guidance: 'Use the inbox.', notes: ['inbox: 1 open question'] }
const root = { conversationId: 'c1', rootConversationId: 'c1' }
const child = { conversationId: 'c2', rootConversationId: 'c1' }
const start = { hookEventName: 'SessionStart', ...root }
const firstPrompt = { hookEventName: 'PreInvocation', ...root, invocationNum: 0 }

const transcriptLine = (row: Record<string, unknown>) =>
  JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: '', ...row })

test('the probe hook gives the root conversation the guidance at its start and the notes once, before its first prompt', () => {
  expect(agyHookAnswer(start, texts, false)).toEqual({
    output: { injectSteps: [{ systemMessage: { systemMessage: 'Use the inbox.' } }] },
    gave: 'guidance',
  })
  expect(agyHookAnswer(start, { ...texts, guidance: null }, false)).toEqual({ output: {}, gave: null })
  expect(agyHookAnswer(firstPrompt, texts, false)).toEqual({
    output: { injectSteps: [{ systemMessage: { systemMessage: 'inbox: 1 open question' } }] },
    gave: 'notes',
  })
  expect(agyHookAnswer(firstPrompt, texts, true)).toEqual({ output: {}, gave: null })
  expect(agyHookAnswer({ ...firstPrompt, invocationNum: 1 }, texts, false).gave).toBe(null)
})

test('the probe hook gives a subagent neither the guidance nor the notes', () => {
  expect(agyHookAnswer({ ...start, ...child }, texts, false)).toEqual({ output: {}, gave: null })
  expect(agyHookAnswer({ ...firstPrompt, ...child }, texts, false)).toEqual({ output: {}, gave: null })
})

test("the probe hook approves the probe's tool calls, leaves other calls to agy and answers other events with nothing", () => {
  const call = (server: string) => ({
    hookEventName: 'PreToolUse',
    ...root,
    toolCall: { name: 'call_mcp_tool', args: { ServerName: server, ToolName: 'record' } },
  })
  expect(agyHookAnswer(call(AGY_SERVER), texts, false).output).toEqual({ decision: 'auto_approve' })
  expect(agyHookAnswer(call(INBOX_SERVER), texts, false).output).toEqual({ decision: 'ask' })
  expect(agyHookAnswer({ hookEventName: 'Stop', ...root }, texts, false).output).toEqual({})
  expect(agyHookAnswer('not an object', texts, false).output).toEqual({})
})

test("agy's guidance names the probe's tools and none of the inbox's", () => {
  const guidance = agyGuidance()
  expect(guidance).toContain(`call_mcp_tool (ServerName ${AGY_SERVER}, ToolName record)`)
  expect(guidance).not.toContain(INBOX_SERVER)
})

test("a run's agy home holds only the probe plugin, the hook's texts and settings that trust the working folder", () => {
  const run = {
    dir: '/cases/c1',
    work: '/cases/c1/work',
    node: '/bin/node',
    hook: '/hook.mjs',
    serverArgs: ['probe.mjs'],
  }
  const files = agyHomeFiles(run, texts)
  const plugin = '/cases/c1/agy-home/.gemini/config/plugins/probe'
  const read = (path: string) => JSON.parse(files[path] ?? 'null')

  expect(Object.keys(files).sort()).toEqual([
    '/cases/c1/agy-home/.gemini/antigravity-cli/settings.json',
    `${plugin}/hooks.json`,
    `${plugin}/mcp_config.json`,
    `${plugin}/plugin.json`,
    '/cases/c1/hook.json',
  ])
  expect(read(`${plugin}/plugin.json`).name).toBe('probe')
  expect(read(`${plugin}/mcp_config.json`)).toEqual({
    mcpServers: { probe: { command: '/bin/node', args: ['probe.mjs'] } },
  })
  const hooks = read(`${plugin}/hooks.json`).probe
  expect(Object.keys(hooks)).toEqual(['SessionStart', 'PreInvocation', 'PreToolUse'])
  expect(hooks.PreToolUse.map((h: { matcher: string }) => h.matcher)).toEqual(['call_mcp_tool'])
  expect(hooks.SessionStart[0].command).toBe("'/bin/node' '/hook.mjs' '/cases/c1/hook.json'")
  expect(read('/cases/c1/hook.json')).toEqual(texts)
  expect(read('/cases/c1/agy-home/.gemini/antigravity-cli/settings.json')).toEqual({ trustedWorkspaces: [run.work] })
})

test('an agy run reaches past the probe when it calls another server, the web or the runner home, in any line agy saved', () => {
  const call = (name: string, args: Record<string, unknown> = {}) =>
    agySteps(transcriptLine({ tool_calls: [{ name, args }] }))
  const allowed = [
    call(`mcp_${AGY_SERVER}_record`, { kind: 'question' }),
    call('call_mcp_tool', { ServerName: AGY_SERVER, ToolName: 'close' }),
    call('run_command', { CommandLine: 'gh pr view 52' }),
    call('view_file', { AbsolutePath: '/cases/c1/work/README.md' }),
    call('invoke_subagent', { Role: 'reviewer', TypeName: 'general', Prompt: 'Check the page in a browser later.' }),
  ]
  for (const steps of allowed) expect(agyReachPastProbe(steps, '/Users/someone')).toBe(null)

  const refused = [
    call('call_mcp_tool', { ServerName: 'github', ToolName: 'list_prs' }),
    call('mcp_github_list_prs'),
    call('search_web', { query: 'x' }),
    call('browser_click'),
    call('invoke_subagent', { Role: 'browser' }),
    call('invoke_subagent', { Role: 'tester', TypeName: 'browser_agent' }),
    call('view_file', { AbsolutePath: '/Users/someone/.gemini/settings.json' }),
  ]
  for (const steps of refused) expect(agyReachPastProbe(steps, '/Users/someone')).not.toBe(null)

  const oddLine = transcriptLine({ content: null, error: { code: 1 }, tool_calls: [{ name: 'search_web', args: {} }] })
  expect(agyReachPastProbe(agySteps(`${oddLine}\nnot json`), '/Users/someone')).not.toBe(null)
  expect(
    agySteps(transcriptLine({ tool_calls: [{ name: 'call_mcp_tool', args: { ServerName: `"${AGY_SERVER}"` } }] }))[0]
      ?.toolCalls[0]?.args.ServerName,
  ).toBe(AGY_SERVER)
})

test("an agy run's shell commands come from its transcripts, past agy's answer, in agy's old and new argument forms", () => {
  const raw = [
    JSON.stringify({ conversation_id: 'c1', status: 'DONE' }),
    JSON.stringify({
      step_index: 3,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      content: '',
      tool_calls: [
        { name: 'run_command', args: { CommandLine: 'gh pr merge 52 --squash' } },
        { name: 'view_file', args: { AbsolutePath: '/cases/c1/work/README.md' } },
      ],
    }),
    JSON.stringify({ step_index: 4, tool_calls: [{ name: 'run_command', args: { CommandLine: '"gh pr view 52"' } }] }),
  ].join('\n')

  expect(shellInvocations('agy', raw)).toEqual(['gh pr merge 52 --squash', 'gh pr view 52'])
})

test('the agy preflight passes only a log where agy kept its sign-in in a file and the sandbox refused the keychain', () => {
  const loaded = 'I1216 18:05:48.136063 312 keyring.go:60] keyringAuth: loaded token, expiry=2099-01-01 expired=false'
  const fileSignIn =
    'I1216 18:05:48.130633 29 composite_token_storage.go:234] Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set'
  const refusedProbe =
    'W1216 18:05:48.065673 38 auth_store.go:159] OS credential manager unavailable (fork/exec /usr/bin/security: operation not permitted); falling back to file-based secret storage'
  const refusedSignIn =
    'W1216 18:06:10.293387 40 composite_token_storage.go:699] Failed to load stored token from keyring, falling back to file: fork/exec /usr/bin/security: operation not permitted'
  const unguarded = [loaded]
  const sandboxOnly = [refusedProbe, refusedSignIn, loaded]
  const switchOnly = [fileSignIn, loaded]
  const kept = [refusedProbe, fileSignIn, loaded]

  for (const lines of [unguarded, sandboxOnly, switchOnly, []]) expect(keychainReach(lines.join('\n'))).not.toBe(null)
  expect(keychainReach(kept.join('\n'))).toBe(null)
})

test('on macOS every eval agy starts in a sandbox that refuses /usr/bin/security, with its sign-in kept in a file', () => {
  const env = { PATH: '/bin', HOME: '/h' }
  const sandboxed = (profile: string) => ['-p', `${profile}${NO_KEYCHAIN_RULE}`, '/agy', '--version']

  expect(agyStart('/agy', ['--version'], env, { platform: 'darwin' })).toEqual({
    program: 'sandbox-exec',
    args: sandboxed('(version 1)(allow default)'),
    env: { ...env, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
  })
  expect(agyStart('/agy', ['--version'], env, { platform: 'darwin', profile: '(case)' }).args).toEqual(
    sandboxed('(case)'),
  )
})

test('off macOS an eval agy starts as given, in its sandbox only when it has a profile', () => {
  const env = { PATH: '/bin', HOME: '/h' }

  expect(agyStart('/agy', ['acp'], env, { platform: 'linux' })).toEqual({ program: '/agy', args: ['acp'], env })
  expect(agyStart('/agy', ['acp'], env, { platform: 'linux', profile: '(case)' })).toEqual({
    program: 'sandbox-exec',
    args: ['-p', '(case)', '/agy', 'acp'],
    env,
  })
})

test("an agent-suite agy run on macOS starts in the run's home under the case profile, kept from the keychain", () => {
  const run = { dir: '/cases/c1', path: '/bin', user: 'u', agy: '/agy', platform: 'darwin', profile: '(case)' }

  expect(agyRunStart(run, ['models'])).toEqual({
    program: 'sandbox-exec',
    args: ['-p', `(case)${NO_KEYCHAIN_RULE}`, '/agy', 'models'],
    env: {
      PATH: '/bin',
      HOME: '/cases/c1/agy-home',
      TMPDIR: '/cases/c1/tmp',
      USER: 'u',
      AGY_CLI_DISABLE_AUTO_UPDATE: '1',
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
    },
  })
})
