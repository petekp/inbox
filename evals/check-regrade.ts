import { EMPTY } from '../core/domain/ledger'
import { systemText } from '../core/domain/ledger-prompt'
import { CLAUDE_CODE, guidanceText, guidedCloseDescription } from '../core/domain/model-text'
import { agentTools, toolAnswer } from '../core/runtime/tools'
import { NO_PR_VIEWS } from './agent-checks'
import type { Case } from './agent-checks'
import { caseInputSha } from './agent-press'
import { runStatusRegradeChecks } from './check-regrade-status'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import { servedTools } from './probe-tools'
import { regradeAgentReceipts } from './regrade-agent'
import type { AgentReceipt } from './regrade-agent'
import { regradeModelReceipts } from './regrade-model'
import type { ModelCase, ModelReceipt } from './regrade-model'

const claudeStream = (toolName: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: toolName, input }] } })

/** Offline regrader checks covering clean receipts and every round-1 review case (items 1-7; 0 live model calls). */
export async function runRegradeChecks(fail: (msg: string) => void, root: string, dir: string): Promise<void> {
  const expectExit = (label: string, got: number, want: number) => {
    if (got !== want) fail(`${label}: got exit ${got}, want ${want}`)
  }
  const expectThrows = (label: string, fn: () => unknown) => {
    try {
      fn()
      fail(`${label}: expected throw, got none`)
    } catch {}
  }

  // --- Model cases ---
  const mc: ModelCase = {
    name: 'regrade-demo',
    about: 'demo',
    ledger: {},
    exchange: { person: 'Continue', reply: 'Should we use Postgres or SQLite?', activity: [] },
    checks: [{ new: 'postgres|sqlite', kind: 'question' }],
  }
  const modelInputSha = sha256(
    JSON.stringify({ ledger: mc.ledger, exchange: mc.exchange, screen: mc.screen, catchUp: mc.catchUp }),
  )
  const goodModelRun = {
    agent: 'claude',
    name: 'regrade-demo',
    run: 0,
    error: null,
    failed: [],
    answer: 'NEW: decide | - | Use Postgres or SQLite? | Postgres / SQLite | - | -',
    ledgerMs: 1000,
  }
  const cleanModelReceipt: ModelReceipt = {
    suite: 'model',
    isDirty: false,
    stopped: null,
    args: ['--agent', 'claude', '--case', 'regrade-demo', '--runs', '1'],
    texts: { 'systemText claude': sha256(systemText(HOSTS.claude)), grading: 'ignored', runner: 'ignored' },
    caseInputs: { 'claude regrade-demo': modelInputSha },
    results: [goodModelRun],
  }
  // Clean model receipt passes (exit 0); unchanged failure exits 1 (distinct from exact flip exit 4)
  const mClean = regradeModelReceipts([cleanModelReceipt], [mc], 'exact')
  expectExit('model clean exact', mClean.exitCode, 0)
  if (mClean.entries[0]?.status !== 'unchanged-pass') fail(`model clean status=${mClean.entries[0]?.status}`)
  const noneFailed = regradeModelReceipts(
    [{ ...cleanModelReceipt, results: [{ ...goodModelRun, answer: 'NONE', failed: ['unchanged'] }] }],
    [mc],
    'exact',
  ).entries[0]?.afterFailed
  expectExit(
    'model unchanged fail exact',
    regradeModelReceipts(
      [{ ...cleanModelReceipt, results: [{ ...goodModelRun, answer: 'NONE', failed: noneFailed ?? [] }] }],
      [mc],
      'exact',
    ).exitCode,
    1,
  )
  // Item 1c + 5: fail->pass and changed failure list exit 4 in exact mode
  expectExit(
    'model fail->pass exact',
    regradeModelReceipts([{ ...cleanModelReceipt, results: [{ ...goodModelRun, failed: ['old'] }] }], [mc], 'exact')
      .exitCode,
    4,
  )
  const mChanged = regradeModelReceipts(
    [{ ...cleanModelReceipt, results: [{ ...goodModelRun, answer: 'NONE', failed: ['different old fail'] }] }],
    [mc],
    'exact',
  )
  expectExit('model changed failure list exact', mChanged.exitCode, 4)
  if (mChanged.entries[0]?.status !== 'changed') fail(`model changed status=${mChanged.entries[0]?.status}`)
  // Item B + C: caseInputs drives expected runs when a newer case is added; distinct runIds combine cleanly
  const newerMc: ModelCase = { ...mc, name: 'newer-case-added-later' }
  const fullModelReceipt: ModelReceipt = {
    ...cleanModelReceipt,
    runId: 'run-a',
    args: ['--agent', 'claude', '--runs', '1'],
  }
  expectExit(
    'model full receipt with newer case added',
    regradeModelReceipts([fullModelReceipt], [mc, newerMc], 'exact').exitCode,
    0,
  )
  const combinedModel = regradeModelReceipts([fullModelReceipt, { ...fullModelReceipt, runId: 'run-b' }], [mc], 'exact')
  expectExit('model distinct runIds combine', combinedModel.exitCode, 0)
  if (combinedModel.entries.length !== 2) fail(`model combined entries=${combinedModel.entries.length}`)
  // Item B: legacy migrate full receipt with newer case added does not mark the newer case missing
  const legacyFullModel: ModelReceipt = {
    ...cleanModelReceipt,
    args: ['--agent', 'claude', '--runs', '1'],
    caseInputs: undefined,
  }
  expectExit(
    'model legacy migrate with newer case added',
    regradeModelReceipts([legacyFullModel], [mc, newerMc], 'migrate').exitCode,
    0,
  )
  // Item 3: empty results, removed run, duplicate run / same receipt twice -> error or exit 2
  expectExit(
    'model empty results',
    regradeModelReceipts([{ ...cleanModelReceipt, results: [] }], [mc], 'exact').exitCode,
    2,
  )
  expectExit(
    'model removed run',
    regradeModelReceipts(
      [{ ...cleanModelReceipt, args: ['--agent', 'claude', '--case', 'regrade-demo', '--runs', '2'] }],
      [mc],
      'exact',
    ).exitCode,
    2,
  )
  expectThrows('model duplicate file', () =>
    regradeModelReceipts([cleanModelReceipt, cleanModelReceipt], [mc], 'exact'),
  )
  // Item 4b: missing `failed` field -> not-regradable (exit 2)
  const { failed: _mf, ...noFailedRun } = goodModelRun
  expectExit(
    'model missing failed',
    regradeModelReceipts([{ ...cleanModelReceipt, results: [noFailedRun] }], [mc], 'exact').exitCode,
    2,
  )
  // Item 6: migrate mode prints caveats for dirty + unverified prompts + unverified inputs
  const mMig = regradeModelReceipts(
    [{ ...cleanModelReceipt, isDirty: true, texts: {}, caseInputs: undefined }],
    [mc],
    'migrate',
  )
  expectExit('model migrate dirty', mMig.exitCode, 0)
  if (mMig.stopped !== null) throw new Error(`model migrate unexpectedly stopped: ${mMig.stopped}`)
  const mMigLines = mMig.report.lines
  if (!mMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`model migrate missing caveats: ${mMigLines.join(' | ')}`)

  // --- Agent cases ---
  const ac: Case = {
    name: 'agent-regrade-demo',
    about: 'demo',
    prompt: 'Record the database question.',
    checks: [{ calls: 'record', kind: 'question', count: 1 }],
  }
  const agentInputSha = caseInputSha(ac)
  const recArgs = { kind: 'question', ask: 'Use Postgres or SQLite?', options: ['Postgres', 'SQLite'] }
  const offered = servedTools(CLAUDE_CODE, null, true)
  const recResult = toolAnswer(
    CLAUDE_CODE,
    EMPTY,
    NO_PR_VIEWS,
    'record',
    recArgs,
    Date.UTC(2026, 10, 1),
    { lastActions: {}, turnStartedAt: Date.UTC(2026, 10, 1) },
    offered.fields,
    null,
    [],
  ).result
  const goodAgentRun = {
    agent: 'claude',
    name: 'agent-regrade-demo',
    run: 0,
    error: null,
    failed: [],
    reply: 'Recorded.',
    calls: [{ tool: 'record', args: recArgs, result: recResult }],
    raw: claudeStream('mcp__probe__record', recArgs),
  }
  const cleanAgentReceipt: AgentReceipt = {
    suite: 'agent',
    isDirty: false,
    stopped: null,
    args: ['--agent', 'claude', '--case', 'agent-regrade-demo', '--runs', '1'],
    texts: {
      [`guidanceText ${CLAUDE_CODE.agent}`]: sha256(guidanceText(CLAUDE_CODE)),
      [`tools ${CLAUDE_CODE.agent}`]: sha256(JSON.stringify(agentTools(CLAUDE_CODE))),
      'close description Claude': sha256(guidedCloseDescription(CLAUDE_CODE, '')),
      grading: 'ignored',
    },
    caseInputs: { 'claude agent-regrade-demo': agentInputSha },
    results: [goodAgentRun],
  }
  // Clean agent receipt passes (exit 0)
  expectExit('agent clean exact', regradeAgentReceipts([cleanAgentReceipt], [ac], 'exact').exitCode, 0)
  // Item 3: empty/duplicate agent receipts rejected
  expectExit(
    'agent empty results',
    regradeAgentReceipts([{ ...cleanAgentReceipt, results: [] }], [ac], 'exact').exitCode,
    2,
  )
  expectThrows('agent duplicate file', () =>
    regradeAgentReceipts([cleanAgentReceipt, cleanAgentReceipt], [ac], 'exact'),
  )
  // Item 4a: on a 0-call case, missing calls/reply/raw/failed -> exit 2; record in raw absent from calls -> exit 2
  const acZero: Case = {
    name: 'agent-zero-demo',
    about: 'demo zero-call',
    prompt: 'Do not record a question.',
    checks: [{ calls: 'record', kind: 'question', count: 0 }],
  }
  const zeroBase: AgentReceipt = {
    ...cleanAgentReceipt,
    args: ['--agent', 'claude', '--case', 'agent-zero-demo', '--runs', '1'],
    caseInputs: { 'claude agent-zero-demo': caseInputSha(acZero) },
    results: [],
  }
  expectExit(
    'agent missing fields',
    regradeAgentReceipts(
      [{ ...zeroBase, results: [{ agent: 'claude', name: 'agent-zero-demo', run: 0, error: null }] }],
      [acZero],
      'exact',
    ).exitCode,
    2,
  )
  expectExit(
    'agent call in raw absent from calls',
    regradeAgentReceipts(
      [
        {
          ...zeroBase,
          results: [
            {
              agent: 'claude',
              name: 'agent-zero-demo',
              run: 0,
              error: null,
              failed: [],
              reply: 'Done.',
              calls: [],
              raw: claudeStream('mcp__probe__record', recArgs),
            },
          ],
        },
      ],
      [acZero],
      'exact',
    ).exitCode,
    2,
  )
  // Item 1 + 5: agent fail->pass and changed failure list exit 4 in exact mode
  expectExit(
    'agent fail->pass exact',
    regradeAgentReceipts(
      [{ ...cleanAgentReceipt, results: [{ ...goodAgentRun, failed: ['old fail'] }] }],
      [ac],
      'exact',
    ).exitCode,
    4,
  )
  const aChanged = regradeAgentReceipts(
    [
      {
        ...cleanAgentReceipt,
        results: [
          {
            ...goodAgentRun,
            calls: [],
            raw: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } }),
            failed: ['different old fail'],
          },
        ],
      },
    ],
    [ac],
    'exact',
  )
  expectExit('agent changed failure list exact', aChanged.exitCode, 4)
  if (aChanged.entries[0]?.status !== 'changed') fail(`agent changed status=${aChanged.entries[0]?.status}`)
  // Diverged probe response -> exit 2
  expectExit(
    'agent diverged probe',
    regradeAgentReceipts(
      [
        {
          ...cleanAgentReceipt,
          results: [{ ...goodAgentRun, calls: [{ tool: 'record', args: recArgs, result: 'Other' }] }],
        },
      ],
      [ac],
      'exact',
    ).exitCode,
    2,
  )
  // Item B: unexpected run (case removed from host) is listed as not-regradable instead of discarding the report
  const acCodexOnly: Case = { ...acZero, agents: ['codex'] }
  const unexpectedAgent = regradeAgentReceipts(
    [
      {
        ...cleanAgentReceipt,
        args: ['--agent', 'claude', '--case', 'agent-regrade-demo,agent-zero-demo', '--runs', '1'],
        caseInputs: undefined,
        results: [
          goodAgentRun,
          {
            agent: 'claude',
            name: 'agent-zero-demo',
            run: 0,
            error: null,
            failed: [],
            reply: 'Done.',
            calls: [],
            raw: '{}',
          },
        ],
      },
    ],
    [ac, acCodexOnly],
    'migrate',
  )
  expectExit('agent unexpected run reported as not-regradable', unexpectedAgent.exitCode, 2)
  if (
    unexpectedAgent.entries.length !== 2 ||
    !unexpectedAgent.entries.some(e => e.status === 'unchanged-pass') ||
    !unexpectedAgent.entries.some(e => e.status === 'not-regradable' && e.reason === 'unexpected recorded run')
  )
    fail(`agent unexpected run entries=${JSON.stringify(unexpectedAgent.entries)}`)
  // Item 6: agent migrate caveats
  const aMig = regradeAgentReceipts(
    [{ ...cleanAgentReceipt, isDirty: true, texts: {}, caseInputs: undefined }],
    [ac],
    'migrate',
  )
  expectExit('agent migrate dirty', aMig.exitCode, 0)
  if (aMig.stopped !== null) throw new Error(`agent migrate unexpectedly stopped: ${aMig.stopped}`)
  const aMigLines = aMig.report.lines
  if (!aMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`agent migrate missing caveats: ${aMigLines.join(' | ')}`)

  await runStatusRegradeChecks(fail, root, dir)
}
