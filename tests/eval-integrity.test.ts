import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls, parseMaxCost } from '../evals/eval-budget'
import { callsStreamMismatch } from '../evals/eval-calls-check'
import {
  buildSandboxProfile,
  checkClaudeInit,
  checkOmpRunnerHome,
  claudeModelMatches,
  codexTurnError,
  hasCodexCompletedTurn,
  isAuthOrQuotaError,
  isPathWithin,
  nodeAllowReadPaths,
  parseStrictJsonl,
  safeRelativePath,
} from '../evals/eval-isolation'
import { classifyLedgerOutcome, isOverLimitAnswer } from '../evals/model-agents'
import { createStatusModelCall } from '../evals/status-model-call'
import { redactSecrets, redactValue } from '../evals/eval-redact'
import { diagnosticLines, failureLine } from '../codex/src/diagnostics'

test('safeRelativePath and isPathWithin reject traversal and escape paths', () => {
  expect(safeRelativePath('a/b/c.txt')).toBe('a/b/c.txt')
  expect(safeRelativePath('./a/./b')).toBe('a/b')
  expect(safeRelativePath('../secret')).toBeNull()
  expect(safeRelativePath('a/../../b')).toBeNull()
  expect(safeRelativePath('/etc/passwd')).toBeNull()
  expect(safeRelativePath('a\\b')).toBeNull()
  expect(safeRelativePath('a\0b')).toBeNull()
  expect(isPathWithin('/tmp/work', '/tmp/work/img.png')).toBe(true)
  expect(isPathWithin('/tmp/work', '/tmp/work2/img.png')).toBe(false)
  expect(isPathWithin('/tmp/work', '/etc/passwd')).toBe(false)
})

test('buildSandboxProfile omits tmpdir write allowlist and denies whole home and custom config folders', () => {
  const own = '/var/folders/x/inbox-agent-eval-abc123'
  const home = '/Users/tester'
  const profile = buildSandboxProfile(own, {
    runnerHome: home,
    extraDenySubpaths: ['/custom/codex', '/custom/claude'],
    allowReadLiterals: ['/Users/tester/.bun/bin/omp'],
  })
  expect(profile).not.toContain('(allow file-write* (subpath "/var/folders/x")')
  expect(profile).toContain(`(allow file-write* (subpath "${own}")`)
  expect(profile).toContain('(deny file-read* file-write* (regex #"/inbox-agent-eval-[^/]+(/|$)"))')
  expect(profile).toContain(
    `(deny file-read-data (subpath "${home}") (subpath "/custom/codex") (subpath "/custom/claude"))`,
  )
  expect(profile).toContain(`(allow file-read-data (literal "/Users/tester/.bun/bin/omp"))`)
  const denyHomeIdx = profile.indexOf(`(deny file-read-data (subpath "${home}")`)
  const allowOwnIdx = profile.indexOf(`(allow file-read* file-write* (subpath "${own}"))`)
  const denyHarnessIdx = profile.indexOf('(deny file-read-data (regex')
  const allowStateIdx = profile.indexOf(`(allow file-read-data (literal "${own}/state.json"))`)
  expect(denyHomeIdx).toBeGreaterThan(-1)
  expect(allowOwnIdx).toBeGreaterThan(denyHomeIdx)
  expect(denyHarnessIdx).toBeGreaterThan(allowOwnIdx)
  expect(allowStateIdx).toBeGreaterThan(denyHarnessIdx)
})

test('checkClaudeInit rejects 0-tool, extra-tool, missing-tool, disconnected, and plugin sessions', () => {
  const expected = ['mcp__probe__record', 'mcp__probe__close', 'mcp__probe__order_prs', 'mcp__probe__set_milestones']
  const base = { mcp_servers: [{ name: 'probe', status: 'connected' }], tools: expected, plugins: [] }
  expect(checkClaudeInit(base, 'probe', expected)).toBeNull()
  expect(checkClaudeInit({ ...base, tools: [] }, 'probe', expected)).toContain('0 tools')
  expect(checkClaudeInit({ ...base, tools: ['mcp__probe__record'] }, 'probe', expected)).toContain('missing')
  expect(checkClaudeInit({ ...base, tools: [...expected, 'Bash'] }, 'probe', expected)).toContain('unexpected')
  expect(checkClaudeInit({ ...base, mcp_servers: [{ name: 'probe', status: 'failed' }] }, 'probe', expected)).toContain(
    'MCP servers',
  )
  expect(checkClaudeInit({ ...base, plugins: [{ name: 'inbox', path: '/x' }] }, 'probe', expected)).toContain('plugins')
  const skill = { name: 'inbox', path: '/run/skill-plugin' }
  expect(checkClaudeInit({ ...base, plugins: [skill] }, 'probe', expected, skill.path)).toBeNull()
  expect(checkClaudeInit(base, 'probe', expected, skill.path)).toContain('did not load')
  const withInstalled = { ...base, plugins: [skill, { name: 'inbox', path: '/x' }] }
  expect(checkClaudeInit(withInstalled, 'probe', expected, skill.path)).toContain('plugins loaded')
})

test('parseStrictJsonl flags non-JSON and arrays instead of dropping them silently', () => {
  const ok = parseStrictJsonl('{"type":"turn.completed"}\n\n{"type":"item.completed"}\n')
  expect(ok.invalid).toEqual([])
  expect(ok.events.length).toBe(2)
  const bad = parseStrictJsonl('{"ok":true}\nnot-json\n[1,2]\n')
  expect(bad.events).toEqual([{ ok: true }])
  expect(bad.invalid).toEqual(['not-json', '[1,2]'])
})

test('Codex turn checks, tightened outage classification, omp home check, and Claude alias matching', () => {
  expect(hasCodexCompletedTurn([{ type: 'turn.completed' }])).toBe(true)
  expect(hasCodexCompletedTurn([{ type: 'item.completed' }])).toBe(false)
  const failed = codexTurnError([{ type: 'turn.failed', error: { message: '429 Too Many Requests: rate limit' } }])
  expect(failed?.isOutage).toBe(true)
  expect(isAuthOrQuotaError('spend cap reached')).toBe(true)
  expect(isAuthOrQuotaError("You've hit your limit · resets 4pm")).toBe(true)
  expect(isAuthOrQuotaError('usage limit reached')).toBe(true)
  expect(isAuthOrQuotaError('HTTP 503 service unavailable')).toBe(true)
  expect(isAuthOrQuotaError('echo 500 items checked')).toBe(false)
  expect(isAuthOrQuotaError('authentication module tests failed')).toBe(false)
  // Item D + Round 4 #1: null counts as overLimit only when the runner stopped the call at its time limit (isTimedOut).
  expect(isOverLimitAnswer(null, 120_000, 120_000, true)).toBe(true)
  expect(isOverLimitAnswer(null, 120_000, 120_000, false)).toBe(false)
  expect(isOverLimitAnswer('NONE', 45_001, 45_000, false)).toBe(true)
  expect(isOverLimitAnswer('NONE', 45_000, 45_000, false)).toBe(false)
  expect(classifyLedgerOutcome(null, 46_000, 45_000, false, false)).toBe('error')
  expect(classifyLedgerOutcome(null, 46_000, 45_000, true, false)).toBe('outage')
  expect(classifyLedgerOutcome(null, 120_000, 120_000, false, true)).toBe('overLimit')
  expect(classifyLedgerOutcome(null, 120_000, 120_000, true, true)).toBe('outage')
  expect(classifyLedgerOutcome('NONE', 46_000, 45_000, false, false)).toBe('overLimit')
  expect(classifyLedgerOutcome('NONE', 5_000, 45_000, false, false)).toBe('delivered')
  expect(classifyLedgerOutcome(null, 2_000, 45_000, false, false)).toBe('error')
  // Round 3 #4: Codex diagnostic extraction ignores echoed commands containing /login or limit text.
  expect(isAuthOrQuotaError(failureLine(diagnosticLines('user\necho "please run /login"\nassistant\ndone\n')))).toBe(
    false,
  )
  expect(
    isAuthOrQuotaError(failureLine(diagnosticLines("echo /login\nERROR: You've hit your limit · resets 4pm\n"))),
  ).toBe(true)
  // Item E: Node inside ~/.local/bin/node allows only ~/.local/lib, never all of ~/.local.
  expect(nodeAllowReadPaths(['/Users/tester/.local/bin/node'], ['/Users/tester'])).toEqual({
    literals: ['/Users/tester/.local/bin/node'],
    subpaths: ['/Users/tester/.local/lib'],
  })
  expect(nodeAllowReadPaths(['/opt/homebrew/bin/node'], ['/Users/tester'])).toEqual({
    literals: [],
    subpaths: [],
  })
  expect(
    checkOmpRunnerHome(
      [{ type: 'tool_execution_start', toolName: 'bash', args: { cmd: 'cat /Users/me/.ssh/id' } }],
      '/Users/me',
    ),
  ).toContain('runner')
  expect(claudeModelMatches('opus', 'claude-opus-4-6')).toBe(true)
  expect(claudeModelMatches('sonnet', 'claude-sonnet-4-5')).toBe(true)
  expect(claudeModelMatches('sonnet', 'claude-opus-4-6')).toBe(false)
  expect(claudeModelMatches('opus', null)).toBe(false)
})

test('callsStreamMismatch distinguishes tampering, incomplete logs, argument rewrites, and hallucinated tools', () => {
  expect(
    callsStreamMismatch(
      'claude',
      'probe',
      [{ tool: 'record', args: { b: 2, a: 1 } }],
      [
        {
          type: 'assistant',
          message: {
            content: [
              { type: 'tool_use', name: 'mcp__probe__record', input: { a: 1, b: 2 } },
              { type: 'tool_use', name: 'mcp__probe__add', input: {} },
            ],
          },
        },
      ],
    ),
  ).toBeNull()
  // Extra call in log -> tampered (exit 3)
  expect(callsStreamMismatch('claude', 'probe', [{ tool: 'record', args: { a: 1 } }], [])?.kind).toBe('tampered')
  // Rewritten argument in log -> tampered (exit 3)
  expect(
    callsStreamMismatch(
      'omp',
      'probe',
      [{ tool: 'record', args: { ask: 'forged' } }],
      [{ type: 'tool_execution_start', toolCallId: 'b', toolName: 'record', args: { ask: 'real' } }],
    )?.kind,
  ).toBe('tampered')
  // Host showed call missing from log -> incomplete (ungraded, not exit 3)
  expect(
    callsStreamMismatch(
      'omp',
      'probe',
      [],
      [{ type: 'tool_execution_start', toolCallId: 'b', toolName: 'record', args: { ask: 'real' } }],
    )?.kind,
  ).toBe('incomplete')
  expect(
    callsStreamMismatch(
      'codex',
      'probe',
      [{ tool: 'close', args: { id: 'i1' } }],
      [
        {
          type: 'item.started',
          item: { id: '1', type: 'mcp_tool_call', server: 'probe', tool: 'close', arguments: { id: 'i1' } },
        },
        {
          type: 'item.completed',
          item: { id: '1', type: 'mcp_tool_call', server: 'probe', tool: 'close', arguments: { id: 'i1' } },
        },
      ],
    ),
  ).toBeNull()
  expect(
    callsStreamMismatch(
      'agy',
      'probe',
      [{ tool: 'record', args: { kind: 'finding', title: 'recorder check' } }],
      [
        {
          toolCalls: [
            {
              name: 'mcp_probe_probe_record',
              args: { kind: 'finding', title: 'recorder check', toolSummary: 'Record finding in inbox' },
            },
          ],
        },
      ],
    ),
  ).toBeNull()
  expect(
    callsStreamMismatch(
      'agy',
      'probe',
      [{ tool: 'order_prs', args: { ids: ['p1'] } }],
      [
        {
          toolCalls: [
            {
              name: 'call_mcp_tool',
              args: { ServerName: 'probe_probe', ToolName: 'order_prs', Arguments: '{"ids":["p1"]}' },
            },
            { name: 'call_mcp_tool', args: { ServerName: 'probe_probe', ToolName: 'hallucinated', Arguments: '{}' } },
          ],
        },
      ],
    ),
  ).toBeNull()
})

test('redactSecrets covers API keys, Google tokens, JSON refresh tokens, and PEM private keys', () => {
  expect(redactSecrets('err sk-ant-api03-abcdefghijklmnopqrstuv')).toBe('err [REDACTED]')
  expect(redactSecrets('tok ya29.a0AfB_byCdefghijklmnopqrstuv')).toBe('tok [REDACTED]')
  expect(redactSecrets('ref 1//0gAbcdefghijklmnopqrstuvwx')).toBe('ref [REDACTED]')
  expect(redactSecrets('{"refresh_token":"opaque_refresh_secret_12345"}')).toBe('{"refresh_token":"[REDACTED]"}')
  expect(redactSecrets('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----')).toBe(
    '[REDACTED]',
  )
  expect(redactValue({ nested: ['Bearer abcdefghijklmnopqrst'] })).toEqual({ nested: ['Bearer [REDACTED]'] })
  const budget = new CallBudget(2)
  expect([budget.reserve(1), budget.reserve(1), budget.reserve(1)]).toEqual([true, true, false])
  const breaker = new HostCircuitBreaker(3)
  expect([breaker.recordFailure('codex'), breaker.recordFailure('codex'), breaker.recordFailure('codex')]).toEqual([
    false,
    false,
    true,
  ])
  expect(breaker.isOpen('codex')).toBe(true)
  breaker.recordSuccess('codex')
  expect(breaker.isOpen('codex')).toBe(false)
  expect(parseMaxCalls('10')).toBe(10)
  expect(
    formatDryRun({ suite: 'model', agents: ['claude'], cases: 2, runsPerCase: 3, plannedCalls: 6, maxCalls: 19 }),
  ).toContain('planned calls: 6')
})

test('a Status run starts no call once the reported cost reaches --max-cost, and a call with no cost adds nothing', async () => {
  const budget = new CallBudget(100, parseMaxCost('0.25'))
  let calls = 0
  const ask = createStatusModelCall({
    agent: 'claude',
    ask: async () => ({
      text: 'NO CHANGE',
      model: null,
      outputTokens: null,
      callMs: 1,
      costUsd: [0.1, null, 0.2][calls++],
    }),
    breaker: new HostCircuitBreaker(),
    budget,
    statusCalls: { claude: 0, codex: 0, agy: 0 },
    statusCallsMax: 100,
    wait: async () => undefined,
  })
  const answers = []
  for (let n = 0; n < 5; n++)
    answers.push(await ask('prompt', 'system', { call: 'status', reads: 'reply', isRetry: false }))

  expect(calls).toBe(3)
  expect(answers.map(a => a.outcome)).toEqual(['delivered', 'delivered', 'delivered', 'infraError', 'infraError'])
  expect(answers[3]?.error).toBe('cost budget reached ($0.30 reported of $0.25)')
  expect(() => parseMaxCost('-1')).toThrow('--max-cost must be')
  expect(new CallBudget(1, parseMaxCost(undefined)).reserve()).toBe(true)
})
