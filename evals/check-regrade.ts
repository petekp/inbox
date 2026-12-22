import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { EMPTY } from '../core/domain/ledger'
import { systemText } from '../core/domain/ledger-prompt'
import { CLAUDE_CODE, guidanceText, guidedCloseDescription } from '../core/domain/model-text'
import { statusSystem } from '../core/domain/status-prompt'
import { agentTools, toolAnswer } from '../core/runtime/tools'
import { NO_PR_VIEWS } from './agent-checks'
import type { Case } from './agent-checks'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import { servedTools } from './probe-tools'
import { regradeAgentReceipts } from './regrade-agent'
import type { AgentReceipt } from './regrade-agent'
import { regradeModelReceipts } from './regrade-model'
import type { ModelCase, ModelReceipt } from './regrade-model'
import { formatFlipReport } from './regrade-report'
import { regradeStatusReceipts } from './regrade-status'
import type { StatusReceipt } from './regrade-status'
import { gradeReplay } from './status-grade'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'
import { GOOD_RUNS } from '../tests/status-evals-runs'
import { BAD_RUNS } from '../tests/status-evals-bad-runs'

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
  const mMigLines = formatFlipReport('model', 'migrate', mMig.entries, mMig.caveats).lines
  if (!mMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`model migrate missing caveats: ${mMigLines.join(' | ')}`)

  // --- Agent cases ---
  const ac: Case = {
    name: 'agent-regrade-demo',
    about: 'demo',
    prompt: 'Record the database question.',
    checks: [{ calls: 'record', kind: 'question', count: 1 }],
  }
  const agentInputSha = sha256(
    JSON.stringify({
      prompt: ac.prompt,
      ledger: ac.ledger,
      toolLedger: ac.toolLedger,
      files: ac.files,
      bin: ac.bin,
      prViews: ac.prViews,
      delegate: ac.delegate,
      below: ac.below,
      history: ac.history,
    }),
  )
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
  const zeroInputSha = sha256(
    JSON.stringify({
      prompt: acZero.prompt,
      ledger: acZero.ledger,
      toolLedger: acZero.toolLedger,
      files: acZero.files,
      bin: acZero.bin,
      prViews: acZero.prViews,
      delegate: acZero.delegate,
      below: acZero.below,
      history: acZero.history,
    }),
  )
  const zeroBase: AgentReceipt = {
    ...cleanAgentReceipt,
    args: ['--agent', 'claude', '--case', 'agent-zero-demo', '--runs', '1'],
    caseInputs: { 'claude agent-zero-demo': zeroInputSha },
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
  // Item 6: agent migrate caveats
  const aMig = regradeAgentReceipts(
    [{ ...cleanAgentReceipt, isDirty: true, texts: {}, caseInputs: undefined }],
    [ac],
    'migrate',
  )
  expectExit('agent migrate dirty', aMig.exitCode, 0)
  const aMigLines = formatFlipReport('agent', 'migrate', aMig.entries, aMig.caveats).lines
  if (!aMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`agent migrate missing caveats: ${aMigLines.join(' | ')}`)

  // --- Status cases ---
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const goodAnswers = [...GOOD_RUNS['long-turn']!]
  const steps = await runReplay(replay, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: goodAnswers.shift() ?? 'UNCHANGED', callMs: 100 }),
  })
  const graded = gradeReplay(replay, steps)
  const stepRecords = steps.map((s, i) => ({
    label: s.label,
    page: s.text,
    calls: s.calls,
    isStatusFailed: s.isStatusFailed,
    rules: graded[i]!,
  }))
  const cleanStatusReceipt: StatusReceipt = {
    suite: 'status',
    isDirty: false,
    stopped: null,
    args: ['--agent', 'claude', '--replay', 'long-turn', '--runs', '1'],
    texts: { 'status systemText': sha256(statusSystem([], HOSTS.claude)), runner: 'ignored', models: 'm' },
    clis: { claude: '2.1.0' },
    results: [{ agent: 'claude', name: 'long-turn', run: 0, error: null, steps: stepRecords }],
  }
  // Clean status receipt passes (exit 0)
  expectExit(
    'status clean exact',
    (await regradeStatusReceipts([{ path: 'c.json', receipt: cleanStatusReceipt }], 'exact')).exitCode,
    0,
  )

  // Item 1a: weakened grader ignores serves-linked on steps 0-1 (milestone-work-done bad run drops 1 failure -> 0) -> exit 4!
  const mwd = REPLAYS.find(r => r.name === 'milestone-work-done')!
  const mwdBad = [...GOOD_RUNS['milestone-work-done']!]
  mwdBad[BAD_RUNS['milestone-work-done']!.at] = BAD_RUNS['milestone-work-done']!.answer
  const mwdSteps = await runReplay(mwd, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: mwdBad.shift() ?? 'NO CHANGE', callMs: 100 }),
  })
  const mwdGraded = gradeReplay(mwd, mwdSteps)
  const mwdReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    args: ['--agent', 'claude', '--replay', 'milestone-work-done', '--runs', '1'],
    results: [
      {
        agent: 'claude',
        name: 'milestone-work-done',
        run: 0,
        error: null,
        steps: mwdSteps.map((s, i) => ({
          label: s.label,
          page: s.text,
          calls: s.calls,
          isStatusFailed: s.isStatusFailed,
          rules: mwdGraded[i]!,
        })),
      },
    ],
  }
  const weakenedServes = await regradeStatusReceipts([{ path: 'mwd.json', receipt: mwdReceipt }], 'exact', {
    grade: (r, s) =>
      gradeReplay(r, s).map((rs, i) =>
        i < 2 ? rs.map(x => (x.rule === 'serves-linked' ? { ...x, failures: [], fresh: [] } : x)) : rs,
      ),
  })
  expectExit('status weakened serves-linked grader', weakenedServes.exitCode, 4)

  // Item 1b: weakened grader makes isOpportunity always false on clean passing receipt -> exit 4!
  const weakenedOpp = await regradeStatusReceipts([{ path: 'opp.json', receipt: cleanStatusReceipt }], 'exact', {
    grade: (r, s) => gradeReplay(r, s).map(rs => rs.map(x => ({ ...x, isOpportunity: false }))),
  })
  expectExit('status weakened isOpportunity grader', weakenedOpp.exitCode, 4)

  // Item 2a + 2b: timed-out/incomplete Status run & unreadable judge answer -> exit 2 (NOT exit 0!)
  const opSteps = await runReplay(replay, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: null, callMs: 95_000 }),
  })
  const opGraded = gradeReplay(replay, opSteps)
  const opReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    results: [
      {
        agent: 'claude',
        name: 'long-turn',
        run: 0,
        error: null,
        incompleteReason: 'operational failure at step 1',
        steps: opSteps.map((s, i) => ({
          label: s.label,
          page: s.text,
          calls: s.calls,
          isStatusFailed: s.isStatusFailed,
          ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
          rules: opGraded[i]!,
        })),
      },
    ],
  }
  expectExit(
    'status incomplete timeout run',
    (await regradeStatusReceipts([{ path: 'op.json', receipt: opReceipt }], 'exact')).exitCode,
    2,
  )
  const unJudgeReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    args: ['--agent', 'claude', '--replay', 'long-turn', '--runs', '1', '--judge'],
    results: [
      {
        agent: 'claude',
        name: 'long-turn',
        run: 0,
        error: null,
        steps: stepRecords.map((s, i) =>
          replay.steps[i]!.checkpoint ? { ...s, judge: { answer: 'unreadable prose', verdicts: null } } : s,
        ),
      },
    ],
  }
  expectExit(
    'status unreadable judge',
    (await regradeStatusReceipts([{ path: 'uj.json', receipt: unJudgeReceipt }], 'exact')).exitCode,
    2,
  )

  // Item 4c: Status exact rejects missing rules, missing isDirty, missing systemText, and partial promptSha
  const missingRulesSteps = stepRecords.map((s, i) => (i === 0 ? ({ ...s, rules: undefined } as any) : s))
  expectExit(
    'status missing rules',
    (
      await regradeStatusReceipts(
        [
          {
            path: 'r.json',
            receipt: {
              ...cleanStatusReceipt,
              results: [{ ...cleanStatusReceipt.results[0]!, steps: missingRulesSteps }],
            },
          },
        ],
        'exact',
      )
    ).exitCode,
    2,
  )
  const { isDirty: _d, ...noDirtyStatus } = cleanStatusReceipt
  expectExit(
    'status missing isDirty',
    (await regradeStatusReceipts([{ path: 'nd.json', receipt: noDirtyStatus }], 'exact')).exitCode,
    2,
  )
  expectExit(
    'status missing systemText',
    (
      await regradeStatusReceipts(
        [{ path: 'ns.json', receipt: { ...cleanStatusReceipt, texts: { models: 'm' } } }],
        'exact',
      )
    ).exitCode,
    2,
  )
  const partialShaSteps = stepRecords.map((s, i) =>
    i === 1 ? { ...s, calls: s.calls.map(({ promptSha: _, ...c }) => c) } : s,
  )
  expectExit(
    'status partial promptSha',
    (
      await regradeStatusReceipts(
        [
          {
            path: 'ps.json',
            receipt: {
              ...cleanStatusReceipt,
              results: [{ ...cleanStatusReceipt.results[0]!, steps: partialShaSteps }],
            },
          },
        ],
        'exact',
      )
    ).exitCode,
    2,
  )

  // Item 6: status migrate caveats
  const sMig = await regradeStatusReceipts(
    [
      {
        path: 'mig.json',
        receipt: {
          ...cleanStatusReceipt,
          isDirty: true,
          texts: { models: 'm' },
          results: [
            {
              ...cleanStatusReceipt.results[0]!,
              steps: stepRecords.map(s => ({ ...s, calls: s.calls.map(({ promptSha: _, ...c }) => c) })),
            },
          ],
        },
      },
    ],
    'migrate',
  )
  expectExit('status migrate dirty', sMig.exitCode, 0)
  const sMigLines = formatFlipReport('status', 'migrate', sMig.entries, sMig.caveats).lines
  if (!sMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`status migrate missing caveats: ${sMigLines.join(' | ')}`)

  // Item 7 + CLI end-to-end: clean status receipt exits 0; unknown flag exits 2 cleanly (no stack trace)
  const statusPath = join(dir, 'status-receipt.json')
  writeFileSync(statusPath, JSON.stringify(cleanStatusReceipt))
  const cliOk = spawnSync(join(root, 'scripts', 'eval.sh'), ['--regrade', 'status', '--mode', 'exact', statusPath], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  })
  if (cliOk.status !== 0 || !cliOk.stdout.includes('Flip report (status, exact):'))
    fail(`eval.sh --regrade status clean failed: status=${cliOk.status} out=${cliOk.stdout.slice(0, 200)}`)
  const cliBadFlag = spawnSync(join(root, 'scripts', 'eval.sh'), ['--regrade', 'status', '--bogus', statusPath], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  })
  if (cliBadFlag.status !== 2 || cliBadFlag.stderr.includes('at parseArgs'))
    fail(`eval.sh --regrade unknown flag: status=${cliBadFlag.status} stderr=${cliBadFlag.stderr.slice(0, 200)}`)
}
