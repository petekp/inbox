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
  nodeAllowReadPaths,
  parseStrictJsonl,
  safeRelativePath,
} from '../evals/eval-isolation'
import { isOverLimitAnswer } from '../evals/model-agents'
import { redactSecrets, redactValue } from '../evals/eval-redact'
import { gradeReplay, gradeStep } from '../evals/status-grade'
import { checkpointProblem, layerTests } from '../evals/status-report'
import { JUDGE_CHECKS, parseJudgeAnswer } from '../evals/status-judge'
import { createStatusModelCall } from '../evals/status-model-call'
import { REPLAYS } from '../evals/status-replays'
import { runReplay, startSession } from '../evals/status-replay'
import { statusPage } from '../core/view/status-page'
import { pageText } from '../evals/status-page-text'
import { GOOD_RUNS } from './status-evals-runs'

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
  // Item D: null at or past host limit counts as over-limit; null strictly under limit does not.
  expect(isOverLimitAnswer(null, 120_000, 120_000)).toBe(true)
  expect(isOverLimitAnswer(null, 119_999, 120_000)).toBe(false)
  expect(isOverLimitAnswer('NONE', 45_001, 45_000)).toBe(true)
  expect(isOverLimitAnswer('NONE', 45_000, 45_000)).toBe(false)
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

test('operational failure mutes its step and later steps while preserving failures on earlier delivered steps', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const good = [...GOOD_RUNS['long-turn']!]
  // Step 2 (index 1) has a planted regression; step 3 (index 2, catch-up) times out past Claude's 90s catch-up limit.
  const answers = [...good]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  let callIndex = 0
  const steps = await runReplay(replay, {
    agent: 'claude',
    ask: async prompt => {
      if (prompt.includes('<your-answer>')) return { text: 'not valid status lines', callMs: 100 }
      const i = callIndex++
      if (i === 2) return { text: null, callMs: 95_000 }
      return { text: answers[i] ?? 'NO CHANGE', callMs: 100 }
    },
  })
  expect(steps[2]!.calls[0]!.outcome).toBe('timeout')
  expect(steps[2]!.isOperationalFailure).toBe(true)
  const graded = gradeReplay(replay, steps)
  // Earlier delivered step 2 keeps its real failure.
  expect(graded[1]!.find(r => r.rule === 'no-news-no-move')!.failures.length).toBeGreaterThan(0)
  // Step 3 (operational failure) mutes semantic rules except failure-shown.
  const step3Semantic = graded[2]!.filter(r => r.rule !== 'failure-shown')
  expect(step3Semantic.every(r => !r.isOpportunity && r.failures.length === 0)).toBe(true)
  // And the preserved step-2 failure reaches layerTests when the run stays graded (error: null).
  const judgeAnswer = JUDGE_CHECKS.map(c => `${c.id} | pass | Looks right.`).join('\n')
  const judge = { answer: judgeAnswer, verdicts: parseJudgeAnswer(judgeAnswer) }
  const runRecord = {
    agent: 'claude',
    name: replay.name,
    run: 0,
    error: null,
    steps: steps.map((s, i) => ({
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
      rules: graded[i]!,
      ...(i === 0 ? { judge } : {}),
    })),
  }
  const tests = layerTests([{ replay, runs: [runRecord] }], ['claude'], false)
  const target = tests.find(t => t.name === 'long-turn step 2 no-news-no-move')
  expect(target?.failures).toBe(1)
  // Step 3's checkpoint is muted by the operational failure, so checkpointProblem accepts no judge on step 3.
  expect(checkpointProblem(replay, runRecord.steps, true)).toBeNull()
  // And when step 2 times out (>45s mid-turn), step 3 after it is completely muted.
  let idx2 = 0
  const stepsAfterOp = await runReplay(replay, {
    agent: 'claude',
    ask: async () => {
      const i = idx2++
      if (i === 1) return { text: null, callMs: 50_000 }
      return { text: good[i] ?? 'NO CHANGE', callMs: 100 }
    },
  })
  const gradedAfterOp = gradeReplay(replay, stepsAfterOp)
  expect(gradedAfterOp[2]!.every(r => !r.isOpportunity && r.failures.length === 0)).toBe(true)
})

test('createStatusModelCall keeps earlier delivered failures across a within-time network failure and reports quota errors to breaker', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const good = [...GOOD_RUNS['long-turn']!]
  const answers = [...good]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  // Build a 12-step replay where step 3 (index 1, after step 1) fails a rule and step 12 (index 11) hits a network error.
  const repeatedMidTurn = replay.steps[1]!
  const twelveSteps = [
    replay.steps[0]!,
    replay.steps[1]!,
    ...Array.from({ length: 10 }, (_, k) => ({ ...repeatedMidTurn, label: `extra mid-turn ${k + 3}`, at: 30 + k * 5 })),
  ]
  const longReplay = { ...replay, steps: twelveSteps }
  const breaker = new HostCircuitBreaker(3)
  const budget = new CallBudget(100)
  const statusCalls = { claude: 0, codex: 0, agy: 0 }
  let stepCall = 0
  let step12Tries = 0
  const ask = createStatusModelCall({
    agent: 'claude',
    breaker,
    budget,
    statusCalls,
    statusCallsMax: 100,
    callRetries: 2,
    retryWaitMs: 0,
    wait: async () => {},
    ask: async () => {
      if (stepCall === 11) {
        step12Tries++
        return { text: null, callMs: 100, error: 'ECONNRESET: network failure' }
      }
      const i = stepCall++
      return { text: i < 2 ? answers[i]! : 'NO CHANGE', callMs: 100 }
    },
  })
  const steps = await runReplay(longReplay, { agent: 'claude', ask })
  expect(steps.length).toBe(12)
  expect(step12Tries).toBe(3)
  expect(steps[11]!.calls[0]!.outcome).toBe('infraError')
  expect(steps[11]!.calls[0]!.error).toContain('ECONNRESET')
  expect(steps[11]!.isOperationalFailure).toBe(true)
  const graded = gradeReplay(longReplay, steps)
  expect(graded[1]!.find(r => r.rule === 'no-news-no-move')!.failures.length).toBeGreaterThan(0)
  expect(
    graded[11]!.filter(r => r.rule !== 'failure-shown').every(r => !r.isOpportunity && r.failures.length === 0),
  ).toBe(true)
  // Quota errors from createStatusModelCall notify breaker without retrying and open it after 3 hits.
  for (let i = 0; i < 3; i++) {
    const quotaAsk = createStatusModelCall({
      agent: 'codex',
      breaker,
      budget,
      statusCalls,
      statusCallsMax: 100,
      callRetries: 2,
      wait: async () => {},
      ask: async () => ({ text: null, callMs: 100, error: "You've hit your limit · resets 4pm" }),
    })
    const res = await quotaAsk('p', 's', { call: 'status', reads: 'reply', isRetry: false })
    expect(res.outcome).toBe('infraError')
  }
  expect(breaker.isOpen('codex')).toBe(true)
})

test('malformed status answer records malformed outcome and stays a semantic failure', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const steps = await runReplay(replay, {
    agent: 'claude',
    ask: async () => ({ text: 'not a valid status response', callMs: 100 }),
  })
  expect(steps[0]!.calls[0]!.outcome).toBe('malformed')
  expect(steps[0]!.isOperationalFailure).toBeUndefined()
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
  expect(graded.filter(r => r.rule !== 'failure-shown').every(r => !r.isOpportunity && r.failures.length === 0)).toBe(
    true,
  )
})
