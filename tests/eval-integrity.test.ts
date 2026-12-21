import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls } from '../evals/eval-budget'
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
  parseStrictJsonl,
  safeRelativePath,
} from '../evals/eval-isolation'
import { redactSecrets, redactValue } from '../evals/eval-redact'
import { gradeStep } from '../evals/status-grade'
import { REPLAYS } from '../evals/status-replays'
import { startSession } from '../evals/status-replay'
import { statusPage } from '../core/view/status-page'
import { pageText } from '../evals/status-page-text'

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

test('buildSandboxProfile omits tmpdir write allowlist and denies siblings and personal credentials', () => {
  const own = '/var/folders/x/inbox-agent-eval-abc123'
  const home = '/Users/tester'
  const profile = buildSandboxProfile(own, home)
  expect(profile).not.toContain('(allow file-write* (subpath "/var/folders/x")')
  expect(profile).toContain(`(allow file-write* (subpath "${own}")`)
  expect(profile).toContain('(deny file-read* file-write* (regex #"/inbox-agent-eval-[^/]+(/|$)"))')
  expect(profile).toContain(`(allow file-read* file-write* (subpath "${own}"))`)
  expect(profile).toContain(`(literal "${home}/.codex/auth.json")`)
  expect(profile).toContain(`(subpath "${home}/.claude")`)
  expect(profile).toContain(`(subpath "${home}/.gemini/antigravity-cli")`)
  expect(profile).toContain(`(allow file-read-data (literal "${own}/state.json"))`)
  expect(profile).toContain(`(allow file-write-unlink (literal "${own}/state.json"))`)
})

test('checkClaudeInit rejects 0-tool, extra-tool, missing-tool, disconnected, and plugin sessions', () => {
  const expected = ['mcp__probe__record', 'mcp__probe__close', 'mcp__probe__order_prs']
  const base = { mcp_servers: [{ name: 'probe', status: 'connected' }], tools: expected, plugins: [] }
  expect(checkClaudeInit(base, 'probe', expected)).toBeNull()
  expect(checkClaudeInit({ ...base, tools: [] }, 'probe', expected)).toContain('0 tools')
  expect(checkClaudeInit({ ...base, tools: ['mcp__probe__record'] }, 'probe', expected)).toContain('missing')
  expect(checkClaudeInit({ ...base, tools: [...expected, 'Bash'] }, 'probe', expected)).toContain('unexpected')
  expect(checkClaudeInit({ ...base, mcp_servers: [{ name: 'probe', status: 'failed' }] }, 'probe', expected)).toContain(
    'MCP servers',
  )
  expect(checkClaudeInit({ ...base, plugins: [{ name: 'inbox', path: '/x' }] }, 'probe', expected)).toContain('plugins')
})

test('parseStrictJsonl flags non-JSON and arrays instead of dropping them silently', () => {
  const ok = parseStrictJsonl('{"type":"turn.completed"}\n\n{"type":"item.completed"}\n')
  expect(ok.invalid).toEqual([])
  expect(ok.events.length).toBe(2)
  const bad = parseStrictJsonl('{"ok":true}\nnot-json\n[1,2]\n')
  expect(bad.events).toEqual([{ ok: true }])
  expect(bad.invalid).toEqual(['not-json', '[1,2]'])
})

test('Codex turn checks, outage classification, omp home check, and Claude alias matching', () => {
  expect(hasCodexCompletedTurn([{ type: 'turn.completed' }])).toBe(true)
  expect(hasCodexCompletedTurn([{ type: 'item.completed' }])).toBe(false)
  const failed = codexTurnError([{ type: 'turn.failed', error: { message: '429 rate limit exceeded' } }])
  expect(failed?.isOutage).toBe(true)
  expect(isAuthOrQuotaError('spend cap reached')).toBe(true)
  expect(isAuthOrQuotaError('syntax error')).toBe(false)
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

test('callsStreamMismatch verifies calls.jsonl against each host event stream', () => {
  expect(
    callsStreamMismatch(
      'claude',
      'probe',
      [{ tool: 'record' }],
      [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__probe__record' }] } }],
    ),
  ).toBeNull()
  expect(callsStreamMismatch('claude', 'probe', [{ tool: 'record' }], [])).toContain('does not match')
  expect(
    callsStreamMismatch(
      'codex',
      'probe',
      [{ tool: 'close' }],
      [
        { type: 'item.started', item: { id: '1', type: 'mcp_tool_call', server: 'probe', tool: 'close' } },
        { type: 'item.completed', item: { id: '1', type: 'mcp_tool_call', server: 'probe', tool: 'close' } },
      ],
    ),
  ).toBeNull()
  expect(
    callsStreamMismatch(
      'omp',
      'probe',
      [{ tool: 'record' }],
      [
        { type: 'tool_execution_start', toolCallId: 'a', toolName: 'bash' },
        { type: 'tool_execution_start', toolCallId: 'b', toolName: 'record' },
      ],
    ),
  ).toBeNull()
  expect(
    callsStreamMismatch(
      'agy',
      'probe',
      [{ tool: 'order_prs' }],
      [{ toolCalls: [{ name: 'call_mcp_tool', args: { ServerName: 'probe_probe', ToolName: 'order_prs' } }] }],
    ),
  ).toBeNull()
})

test('redactSecrets, redactValue, CallBudget, HostCircuitBreaker, and dry-run formatting', () => {
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuv'
  expect(redactSecrets(`err ${secret}`)).toBe('err [REDACTED]')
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

test('operational failure excludes semantic rules except failure-shown', () => {
  const replay = REPLAYS[0]!
  const session = startSession(replay)
  const page = statusPage(session, 0)
  const graded = gradeStep({
    step: replay.steps[0]!,
    result: {
      index: 0,
      label: 'op fail',
      now: 0,
      session,
      page,
      text: pageText(page),
      facts: { ...replay.start.facts, changed: [] },
      calls: [],
      isStatusFailed: true,
      isOperationalFailure: true,
      readSetAt: null,
    },
    before: { overview: session.ledger.overview, facts: { ...replay.start.facts, changed: [] } },
  })
  const semantic = graded.filter(r => r.rule !== 'failure-shown')
  expect(semantic.every(r => !r.isOpportunity && r.failures.length === 0)).toBe(true)
})
