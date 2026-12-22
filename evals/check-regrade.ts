import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { systemText } from '../core/domain/ledger-prompt'
import { CLAUDE_CODE, guidanceText, guidedCloseDescription } from '../core/domain/model-text'
import { statusSystem } from '../core/domain/status-prompt'
import { agentTools } from '../core/runtime/tools'
import { EMPTY } from '../core/domain/ledger'
import { toolAnswer } from '../core/runtime/tools'
import { NO_PR_VIEWS } from './agent-checks'
import type { Case } from './agent-checks'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import { servedTools } from './probe-tools'
import { regradeAgentReceipt } from './regrade-agent'
import type { AgentReceipt } from './regrade-agent'
import { regradeModelReceipt } from './regrade-model'
import type { ModelCase, ModelReceipt } from './regrade-model'
import { regradeStatusReceipts } from './regrade-status'
import type { StatusReceipt } from './regrade-status'
import { gradeReplay } from './status-grade'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'
import { GOOD_RUNS } from '../tests/status-evals-runs'

/** Offline regrader verification across model, agent, status, and `--regrade` CLI dispatch (0 live model calls). */
export async function runRegradeChecks(fail: (msg: string) => void, root: string, dir: string): Promise<void> {
  // 1. Model regrader: exact ignores runner/grading, rejects dirty/mismatched inputs, detects flips; migrate allows dirty.
  {
    const c: ModelCase = {
      name: 'regrade-demo',
      about: 'demo',
      ledger: {},
      exchange: { person: 'Continue', reply: 'Should we use Postgres or SQLite?', activity: [] },
      checks: [{ new: 'postgres|sqlite', kind: 'question' }],
    }
    const inputSha = sha256(
      JSON.stringify({ ledger: c.ledger, exchange: c.exchange, screen: c.screen, catchUp: c.catchUp }),
    )
    const baseReceipt: ModelReceipt = {
      suite: 'model',
      isDirty: false,
      stopped: null,
      texts: {
        'systemText claude': sha256(systemText(HOSTS.claude)),
        grading: 'old-grading-hash-must-be-ignored',
        runner: 'old-runner-hash-must-be-ignored',
      },
      caseInputs: { 'claude regrade-demo': inputSha },
      results: [
        {
          agent: 'claude',
          name: 'regrade-demo',
          run: 0,
          error: null,
          failed: ['old false fail'],
          answer: 'NEW: decide | - | Use Postgres or SQLite? | Postgres / SQLite | - | -',
          ledgerMs: 1000,
        },
        {
          agent: 'claude',
          name: 'regrade-demo',
          run: 1,
          error: null,
          failed: [],
          answer: 'NONE',
          ledgerMs: 1000,
        },
      ],
    }
    const exact = regradeModelReceipt(baseReceipt, [c], 'exact')
    if (exact.entries[0]?.status !== 'fail->pass')
      fail(`model exact regrade missed fail->pass flip: ${JSON.stringify(exact.entries[0])}`)
    if (exact.entries[1]?.status !== 'pass->fail')
      fail(`model exact regrade missed pass->fail flip: ${JSON.stringify(exact.entries[1])}`)

    const dirtyExact = regradeModelReceipt({ ...baseReceipt, isDirty: true }, [c], 'exact')
    if (dirtyExact.entries.some(e => e.status !== 'not-regradable'))
      fail(`model exact regrade accepted dirty receipt: ${JSON.stringify(dirtyExact.entries)}`)
    const dirtyMigrate = regradeModelReceipt({ ...baseReceipt, isDirty: true }, [c], 'migrate')
    if (dirtyMigrate.entries.some(e => e.status === 'not-regradable'))
      fail(`model migrate regrade rejected dirty receipt: ${JSON.stringify(dirtyMigrate.entries)}`)

    const badInput = regradeModelReceipt(
      { ...baseReceipt, caseInputs: { 'claude regrade-demo': 'different-sha' } },
      [c],
      'migrate',
    )
    if (badInput.entries.some(e => e.status !== 'not-regradable'))
      fail('model regrade accepted counterfactual caseInputs mismatch')

    const legacyBad = regradeModelReceipt(
      { ...baseReceipt, caseInputs: undefined, texts: { 'systemText claude': sha256(systemText(HOSTS.claude)) } },
      [c],
      'exact',
    )
    if (legacyBad.entries.some(e => e.status !== 'not-regradable'))
      fail('model exact regrade accepted legacy receipt lacking caseInputs and prompts hash')
  }

  // 2. Agent regrader: strict probe replay parity + unsupported-evidence detection + flip reporting.
  {
    const c: Case = {
      name: 'agent-regrade-demo',
      about: 'demo',
      prompt: 'Record the database question.',
      checks: [{ calls: 'record', kind: 'question', count: 1 }],
    }
    const inputSha = sha256(
      JSON.stringify({
        prompt: c.prompt,
        ledger: c.ledger,
        toolLedger: c.toolLedger,
        files: c.files,
        bin: c.bin,
        prViews: c.prViews,
        delegate: c.delegate,
        below: c.below,
        history: c.history,
      }),
    )
    const args = { kind: 'question', ask: 'Use Postgres or SQLite?', options: ['Postgres', 'SQLite'] }
    const offered = servedTools(CLAUDE_CODE, null, true)
    const expectedResult = toolAnswer(
      CLAUDE_CODE,
      EMPTY,
      NO_PR_VIEWS,
      'record',
      args,
      Date.UTC(2026, 10, 1),
      { lastActions: {}, turnStartedAt: Date.UTC(2026, 10, 1) },
      offered.fields,
      null,
      [],
    ).result
    const agentReceipt: AgentReceipt = {
      suite: 'agent',
      isDirty: false,
      stopped: null,
      texts: {
        [`guidanceText ${CLAUDE_CODE.agent}`]: sha256(guidanceText(CLAUDE_CODE)),
        [`tools ${CLAUDE_CODE.agent}`]: sha256(JSON.stringify(agentTools(CLAUDE_CODE))),
        'close description Claude': sha256(guidedCloseDescription(CLAUDE_CODE, '')),
        grading: 'old-grading-ignored',
      },
      caseInputs: { 'claude agent-regrade-demo': inputSha },
      results: [
        {
          agent: 'claude',
          name: 'agent-regrade-demo',
          run: 0,
          error: null,
          failed: ['old fail'],
          reply: 'Recorded.',
          calls: [{ tool: 'record', args, result: expectedResult }],
          raw: '',
        },
        {
          agent: 'claude',
          name: 'agent-regrade-demo',
          run: 1,
          error: null,
          failed: [],
          reply: 'Recorded.',
          calls: [{ tool: 'record', args, result: 'Diverged probe response' }],
          raw: '',
        },
      ],
    }
    const regraded = regradeAgentReceipt(agentReceipt, [c], 'exact')
    if (regraded.entries[0]?.status !== 'fail->pass')
      fail(`agent regrade failed valid probe replay: ${JSON.stringify(regraded.entries[0])}`)
    if (regraded.entries[1]?.status !== 'not-regradable' || !regraded.entries[1]?.reason?.includes('diverged'))
      fail(`agent regrade did not reject diverged probe result: ${JSON.stringify(regraded.entries[1])}`)

    // Missing previewFiles evidence -> unsupported-evidence.
    const previewCase: Case = {
      ...c,
      name: 'agent-preview-demo',
      checks: [
        {
          newQuestion: {
            recommend: 'Postgres',
            choices: [{ label: 'Postgres', preview: 'a.png' }, { label: 'SQLite' }],
          },
        },
      ],
    }
    const previewRes = regradeAgentReceipt(
      {
        ...agentReceipt,
        caseInputs: { 'claude agent-preview-demo': inputSha },
        results: [{ ...agentReceipt.results[0]!, name: 'agent-preview-demo' }],
      },
      [previewCase],
      'exact',
    )
    if (
      previewRes.entries[0]?.status !== 'not-regradable' ||
      !previewRes.entries[0]?.reason?.includes('unsupported-evidence')
    )
      fail(`agent regrade missed missing previewFiles evidence: ${JSON.stringify(previewRes.entries[0])}`)
  }

  // 3. Status regrader: promptSha check, texts.runner excluded, counterfactual page mismatch rejected, flips detected.
  {
    const replay = REPLAYS.find(r => r.name === 'long-turn')!
    const answers = [...GOOD_RUNS['long-turn']!]
    const steps = await runReplay(replay, {
      agent: 'claude',
      hash: sha256,
      ask: async () => ({ text: answers.shift() ?? 'UNCHANGED', callMs: 100 }),
    })
    const graded = gradeReplay(replay, steps)
    const stepRecords = steps.map((s, i) => ({
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      rules: graded[i]!,
    }))
    const receipt: StatusReceipt = {
      suite: 'status',
      isDirty: false,
      stopped: null,
      args: ['--agent', 'claude', '--replay', 'long-turn', '--runs', '1'],
      texts: {
        'status systemText': sha256(statusSystem([], HOSTS.claude)),
        runner: 'different-runner-hash-must-be-ignored',
        models: 'm',
      },
      clis: { claude: '2.1.0' },
      results: [{ agent: 'claude', name: 'long-turn', run: 0, error: null, steps: stepRecords }],
    }
    const ok = await regradeStatusReceipts([{ path: 'mem.json', receipt }], 'exact')
    if (ok.entries[0]?.status !== 'unchanged-pass')
      fail(`status exact regrade failed clean replay: ${JSON.stringify(ok.entries[0])}`)

    // Tampered promptSha must be refused as not-regradable.
    const badShaSteps = stepRecords.map((s, i) =>
      i === 0 ? { ...s, calls: s.calls.map(c => ({ ...c, promptSha: 'wrong-sha' })) } : s,
    )
    const badSha = await regradeStatusReceipts(
      [
        {
          path: 'mem.json',
          receipt: { ...receipt, results: [{ ...receipt.results[0]!, steps: badShaSteps }] },
        },
      ],
      'exact',
    )
    if (badSha.entries[0]?.status !== 'not-regradable' || !badSha.entries[0]?.reason?.includes('promptSha'))
      fail(`status exact regrade missed promptSha mismatch: ${JSON.stringify(badSha.entries[0])}`)

    // Counterfactual page mismatch must be refused even in migrate mode.
    const badPageSteps = stepRecords.map((s, i) => (i === 0 ? { ...s, page: 'different rendered page' } : s))
    const badPage = await regradeStatusReceipts(
      [
        {
          path: 'mem.json',
          receipt: { ...receipt, results: [{ ...receipt.results[0]!, steps: badPageSteps }] },
        },
      ],
      'migrate',
    )
    if (badPage.entries[0]?.status !== 'not-regradable')
      fail(`status migrate regrade accepted counterfactual page mismatch: ${JSON.stringify(badPage.entries[0])}`)

    // CLI dispatch via ./scripts/eval.sh --regrade status --mode exact (0 auth/CLI checks, 0 model calls).
    const statusPath = join(dir, 'status-receipt.json')
    writeFileSync(statusPath, JSON.stringify(receipt))
    try {
      const out = execFileSync(
        join(root, 'scripts', 'eval.sh'),
        ['--regrade', 'status', '--mode', 'exact', statusPath],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 60_000,
        },
      )
      if (!out.includes('Flip report (status, exact):') || !out.includes('passes'))
        fail(`eval.sh --regrade status unexpected output: ${out.slice(0, 300)}`)
    } catch (e) {
      fail(`eval.sh --regrade status failed: ${String(e)}`)
    }
  }
}
