import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { run } from '../node-host/run'
import { codexAsk, MODEL } from '../codex/src/update'
import { INBOX_MODEL } from '../antigravity/src/inbox-model'
import type { CaseFile } from './agent-press'
import { agyVersion } from './agy-agent'
import { agyCli } from './agy-cli'
import { preflightLine, startAgyRoute } from './agy-model'
import { CLAUDE_MODEL } from './claude-model'
import { codexCli } from './codex-cli'
import { DEFAULT_CALL_GUARD, runAgentComparePreflights } from './compare-cli'
import { runInterleavedStage } from './compare-exec'
import type { ExecContext, TrialTarget } from './compare-exec'
import { loadHeadSlice } from './compare-export'
import type { ControlProbePaths } from './compare-export'
import { CallBudget, HostCircuitBreaker, parseMaxCalls } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { IsolationError } from './eval-errors'
import { provenance, resultsPath, writeResults } from './eval-receipts'
import { readCases, runCount } from './harness'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import { countEndpoint, endpointAgentCase, endpointInputHash, readAdmissions, writeAdmissions } from './release-count'
import {
  applyCalibrationAdmissions,
  CALIBRATION_MAX_FAILS,
  CALIBRATION_RUNS,
  evaluateReleaseGate,
  RELEASE_CRITICAL,
  RELEASE_RUNS,
  releaseThreshold,
  unadmittedEndpoints,
} from './release-critical'
import type { ReleaseEndpoint, ReleaseHost } from './release-critical'
import { claudeCallRecord, requestShapes, shapeLine } from './request-shape'
import { REPLAYS } from './status-replays'

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()
const DEFAULT_OMP_MODEL = 'anthropic/claude-opus-5-5'
const DEFAULT_AGY_MODEL = 'gemini-4-neon-medium'

function parseCsv(raw: string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined
  const out = raw
    .flatMap(s => s.split(','))
    .map(s => s.trim())
    .filter(Boolean)
  if (out.length === 0) throw new Error('Filter flag cannot be empty')
  return out
}

function selectEndpoints(opts: { suite?: string; agent?: string; endpoint?: string[] }): readonly ReleaseEndpoint[] {
  let list = [...RELEASE_CRITICAL]
  if (opts.suite && opts.suite !== 'all') {
    const suites = opts.suite
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    const valid = new Set(['model', 'agent', 'status'])
    for (const s of suites) if (!valid.has(s)) throw new Error(`Unknown --suite ${s}`)
    list = list.filter(e => suites.includes(e.suite))
  }
  if (opts.agent && opts.agent !== 'all') {
    const preset: Record<string, ReleaseHost[]> = {
      both: ['claude', 'codex'],
      claude: ['claude'],
      codex: ['codex'],
      omp: ['omp'],
      agy: ['agy'],
    }
    const hosts = preset[opts.agent] ?? opts.agent.split(',').map(s => s.trim() as ReleaseHost)
    const valid = new Set<ReleaseHost>(['claude', 'codex', 'omp', 'agy'])
    for (const h of hosts) if (!valid.has(h)) throw new Error(`Unknown --agent ${opts.agent}`)
    list = list.filter(e => hosts.includes(e.host))
  }
  const ids = parseCsv(opts.endpoint)
  if (ids) {
    const known = new Set(RELEASE_CRITICAL.map(e => e.id))
    const unknown = ids.filter(id => !known.has(id))
    if (unknown.length > 0) throw new Error(`Unknown --endpoint id(s): ${unknown.join(', ')}`)
    list = list.filter(e => ids.includes(e.id))
  }
  if (list.length === 0) throw new Error('No release endpoints matched the selection')
  return list
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      suite: { type: 'string', default: 'all' },
      agent: { type: 'string', default: 'all' },
      endpoint: { type: 'string', multiple: true },
      runs: { type: 'string' },
      calibrate: { type: 'boolean', default: false },
      admissions: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'max-calls': { type: 'string' },
      'claude-model': { type: 'string', default: 'opus' },
      'omp-model': { type: 'string', default: DEFAULT_OMP_MODEL },
      'agy-model': { type: 'string', default: DEFAULT_AGY_MODEL },
      out: { type: 'string' },
    },
  })

  const endpoints = selectEndpoints({ suite: values.suite, agent: values.agent, endpoint: values.endpoint })
  const mode = values.calibrate ? 'release-calibrate' : 'release'
  const minRuns = values.calibrate ? CALIBRATION_RUNS : RELEASE_RUNS
  const targetRuns = values.runs ? runCount(values.runs) : minRuns
  if (targetRuns < minRuns) {
    console.error(`--runs ${targetRuns} is too small for ${mode}: need at least ${minRuns} run(s) per endpoint.`)
    return 2
  }

  const admissionsPath = values.admissions ?? join(ROOT, 'evals/release-admitted.json')
  const admissions = readAdmissions(admissionsPath)
  const selectedIds = new Set(endpoints.map(e => e.id))
  const omitted = RELEASE_CRITICAL.filter(e => !selectedIds.has(e.id)).map(e => e.id)

  const plannedCalls = endpoints.length * targetRuns
  const maxCalls =
    values['max-calls'] !== undefined ? parseMaxCalls(values['max-calls']) : Math.ceil(plannedCalls * 1.25) + 10

  const headProbes: ControlProbePaths = {
    probe: fileURLToPath(new URL('./probe.mjs', import.meta.url)),
    ompProbe: fileURLToPath(new URL('./omp-probe.mjs', import.meta.url)),
    agyHook: fileURLToPath(new URL('./agy-probe-hook.mjs', import.meta.url)),
  }
  const head = loadHeadSlice(ROOT, headProbes)
  let agyRoute: Awaited<ReturnType<typeof startAgyRoute>> | null = null
  let codexData: string | null = null

  try {
    const modelByName = new Map(readCases<ModelCase>(join(ROOT, 'evals/cases')).cases.map(c => [c.name, c]))
    const agentByName = new Map(readCases<CaseFile>(join(ROOT, 'evals/agent-cases')).cases.map(c => [c.name, c]))
    const replayByName = new Map(REPLAYS.map(r => [r.name, r]))

    const targets: TrialTarget[] = endpoints.map(ep => {
      if (ep.suite === 'model') {
        const mc = modelByName.get(ep.caseName)
        if (!mc) throw new Error(`Missing model case ${ep.caseName} for ${ep.id}`)
        return { suite: 'model', host: ep.host, name: ep.caseName, modelCase: mc }
      }
      if (ep.suite === 'agent') {
        const ac = agentByName.get(ep.caseName)
        if (!ac) throw new Error(`Missing agent case ${ep.caseName} for ${ep.id}`)
        return { suite: 'agent', host: ep.host, name: ep.caseName, agentCase: endpointAgentCase(ep, ac) }
      }
      const rp = replayByName.get(ep.replayName)
      if (!rp) throw new Error(`Missing status replay ${ep.replayName} for ${ep.id}`)
      return { suite: 'status', host: ep.host, name: ep.replayName, replay: rp }
    })

    const requested: Record<string, string> = {
      'model:claude': CLAUDE_MODEL,
      'model:codex': MODEL,
      'model:agy': INBOX_MODEL,
      'status:claude': CLAUDE_MODEL,
      'status:codex': MODEL,
      'status:agy': INBOX_MODEL,
      'agent:claude': values['claude-model'],
      'agent:codex': MODEL,
      'agent:omp': values['omp-model'],
      'agent:agy': values['agy-model'],
    }
    const inputHashes: Record<string, string> = {}
    for (const [i, ep] of endpoints.entries()) {
      const target = targets[i]
      if (!target) continue
      const reqModel = requested[`${ep.suite}:${ep.host}`] ?? ep.host
      inputHashes[ep.id] = endpointInputHash(ep, head.slice, target, reqModel)
    }

    const unadmitted = values.calibrate ? [] : unadmittedEndpoints(endpoints, admissions, inputHashes)
    const unadmittedById = new Map(unadmitted.map(u => [u.id, u.reason]))

    console.log(
      `Release gate (${mode}): ${endpoints.length} of ${RELEASE_CRITICAL.length} endpoint(s) x ${targetRuns} run(s) = ${plannedCalls} planned call(s) (budget cap ${maxCalls})`,
    )
    for (const ep of endpoints) {
      const th = releaseThreshold(targetRuns, ep.p0, RELEASE_CRITICAL.length)
      const bar = values.calibrate
        ? `admit <= ${CALIBRATION_MAX_FAILS}/${targetRuns}`
        : `blocks at ${th.blocksAt}/${targetRuns}`
      const rec = admissions.admitted[ep.id]
      const problem = unadmittedById.get(ep.id)
      const admTag = values.calibrate
        ? ''
        : problem
          ? ` [RECALIBRATE: ${problem}]`
          : ` [admitted ${rec?.failed}/${rec?.graded}]`
      console.log(`  - ${ep.id} (${bar})${admTag}: ${ep.about}`)
    }
    if (omitted.length > 0) {
      console.log(`Omitted endpoints (${omitted.length} of ${RELEASE_CRITICAL.length}): ${omitted.join(', ')}`)
    }
    if (values.calibrate) {
      console.log(
        'Calibration rule: <= 2/24 admits ~2%-fail endpoints (98.7%), drops 10%-fail endpoints in 43.6% of runs, and admits 20%-fail endpoints in 11.5% of runs.',
      )
    }

    if (values['dry-run']) {
      if (unadmitted.length > 0) {
        console.log(
          `Admission warning: ${unadmitted.length} selected endpoint(s) need calibration in ${admissionsPath}: ${unadmitted.map(u => u.id).join(', ')}.`,
        )
      }
      console.log(
        `Dry run: ${mode}, ${endpoints.length} endpoint(s), ${plannedCalls} planned call(s), maxCalls cap ${maxCalls}`,
      )
      return 0
    }

    if (!values.calibrate && unadmitted.length > 0) {
      console.error(`Refused to run release gate: endpoint(s) need calibration (${admissionsPath}):`)
      for (const u of unadmitted) console.error(`  - ${u.id}: ${u.reason}`)
      console.error(
        `Calibrate again: ./scripts/eval.sh --release --calibrate --endpoint ${unadmitted.map(u => u.id).join(',')}`,
      )
      return 2
    }

    if (plannedCalls > DEFAULT_CALL_GUARD && values['max-calls'] === undefined) {
      console.error(
        `Refused to launch: planned calls (${plannedCalls}) exceeds the ${DEFAULT_CALL_GUARD}-call guard. Pass --max-calls ${maxCalls} to proceed.`,
      )
      return 2
    }

    const activeHosts = [...new Set(endpoints.map(e => e.host))]
    const needsInboxClaude = endpoints.some(e => e.host === 'claude' && e.suite !== 'agent')
    const needsInboxAgy = endpoints.some(e => e.host === 'agy' && e.suite !== 'agent')
    const needsCodexInbox = endpoints.some(e => e.host === 'codex' && e.suite !== 'agent')

    const cliSpecs = Object.fromEntries(
      activeHosts.map(a => [a, a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a]),
    )
    const cliBefore = snapshotClis(cliSpecs)

    agyRoute = needsInboxAgy ? await startAgyRoute(head.slice.modelSystem('agy')) : null
    const shapes = needsInboxClaude ? await requestShapes(null) : null
    const claudeCall = claudeCallRecord(shapes, needsInboxClaude)

    const releaseMeta: Record<string, unknown> = {
      mode,
      targetRuns,
      endpoints: endpoints.map(e => e.id),
      omittedEndpoints: omitted,
      admissionsFile: relative(ROOT, admissionsPath),
      inputHashes,
      callSettings: head.callSettings,
      verdict: 'running',
    }
    const about = {
      ...provenance(
        mode,
        Object.fromEntries(activeHosts.map(a => [a, a === 'agy' ? agyVersion : a === 'codex' ? codexCli : a])),
        { ...(claudeCall === null ? {} : { 'claude call': JSON.stringify(claudeCall) }) },
        { bundleSha: bundleSha256(process.argv[1]), cliHashes: cliBefore },
      ),
      release: releaseMeta,
      agySession: agyRoute?.settings ?? null,
      claudeCall,
    }
    const outPath = resultsPath(values.out, about)

    const shapeFailure = needsInboxClaude ? shapes?.problems.join('; ') || null : null
    const preflightFailure = agyRoute?.failure || shapeFailure
    if (preflightFailure) {
      console.log(
        preflightLine(
          activeHosts.filter((a): a is ModelAgent => a !== 'omp'),
          agyRoute,
        ),
      )
      if (shapes) console.log(shapeLine(shapes))
      releaseMeta.verdict = agyRoute?.isIsolation || shapeFailure ? 'stopped' : 'incomplete'
      writeResults(outPath, about, [], `preflight: ${preflightFailure}`)
      return agyRoute?.isIsolation || shapeFailure ? 3 : 2
    }

    const agentPreflight = await runAgentComparePreflights(targets, true, headProbes, values['agy-model'])
    if (agentPreflight) {
      releaseMeta.verdict = agentPreflight.code === 3 ? 'stopped' : 'incomplete'
      if (agentPreflight.code === 3) writeResults(outPath, about, [], `preflight: ${agentPreflight.message}`)
      console.error(agentPreflight.message)
      return agentPreflight.code
    }

    const codexHomeDir = process.env.CODEX_HOME || join(homedir(), '.codex')
    if (needsCodexInbox && !existsSync(join(codexHomeDir, 'auth.json'))) {
      console.error(`The Codex runs need a Codex sign-in in ${join(codexHomeDir, 'auth.json')}, not the keyring`)
      return 2
    }
    codexData = mkdtempSync(join(tmpdir(), 'inbox-release-codex-'))
    const askCodex = codexAsk(run, codexCli, codexData, codexHomeDir, { strictHome: true, keepSignIn: false })

    const budget = new CallBudget(maxCalls)
    const breaker = new HostCircuitBreaker()
    const statusCalls: Record<ModelAgent, number> = { claude: 0, codex: 0, agy: 0 }
    const ctx: ExecContext = {
      candidate: { slice: head.slice, probes: head.probePaths },
      control: { slice: head.slice, probes: head.probePaths },
      askCodex,
      agyRoute,
      budget,
      breaker,
      isGuided: true,
      without: [],
      claudeAgentModel: values['claude-model'],
      ompModel: values['omp-model'],
      agyAgentModel: values['agy-model'],
      requested,
      statusCalls,
      statusCallsMax: maxCalls,
    }

    const stage = await runInterleavedStage(
      ctx,
      targets,
      targetRuns,
      'stage1',
      Date.now() >>> 0,
      partial => writeResults(outPath, about, partial, null),
      { candidateOnly: true },
    )
    const cliChanged = changedCliSnapshots(cliBefore, snapshotClis(cliSpecs))
    for (const c of cliChanged) console.log(`CLI changed: ${c}`)

    const counts = endpoints.map(ep => countEndpoint(ep, stage.results))
    const result = evaluateReleaseGate({
      counts,
      targetRuns,
      stopped: stage.stopped,
      hasCliChange: cliChanged.length > 0,
      calibrate: values.calibrate,
      totalEndpoints: RELEASE_CRITICAL.length,
      omittedEndpoints: omitted,
    })

    if (values.calibrate && stage.stopped === null && cliChanged.length === 0) {
      const updated = applyCalibrationAdmissions(admissions, result.endpoints, {
        receipt: relative(ROOT, outPath),
        commit: about.commit,
        date: about.date,
        inputHashes,
      })
      writeAdmissions(admissionsPath, updated.next)
      releaseMeta.admitted = updated.admitted
      releaseMeta.rejected = updated.rejected
    }

    releaseMeta.verdict = result.verdict
    writeResults(outPath, about, stage.results, stage.stopped)

    console.log(`\nRelease gate results (union FWER bound ${(result.unionFwerBound * 100).toFixed(2)}%):`)
    for (const e of result.endpoints) {
      const tag = e.isBlocked ? 'BLOCK' : e.isIncomplete ? 'INCOMPLETE' : 'ok'
      const bar = values.calibrate ? `admit <= ${CALIBRATION_MAX_FAILS}` : `blocks at ${e.blocksAt}`
      console.log(`  ${tag} ${e.endpoint.id}: ${e.failed}/${e.graded} failed (${bar}, p=${e.pValue.toFixed(4)})`)
    }
    if (result.omitted.length > 0) {
      console.log(
        `Omitted endpoints (${result.omitted.length} of ${RELEASE_CRITICAL.length}): ${result.omitted.join(', ')}`,
      )
    }
    const cost = stage.results.reduce((sum, t) => sum + (t.costUsd ?? 0), 0)
    console.log(`\nClaude calls cost $${cost.toFixed(2)} USD. Calls reserved: ${budget.used}/${budget.max}.`)
    const verdictLine =
      result.verdict === 'partial pass'
        ? `partial pass (${endpoints.length} of ${RELEASE_CRITICAL.length} endpoints ran; omitted: ${result.omitted.join(', ')})`
        : result.verdict
    console.log(`Verdict: ${verdictLine}`)
    console.log(`Results: ${outPath}${about.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
    return result.exitCode
  } finally {
    if (codexData) rmSync(codexData, { recursive: true, force: true })
    agyRoute?.remove()
    head.cleanup()
  }
}

main()
  .then(code => process.exit(code))
  .catch(err => {
    const code = err instanceof IsolationError ? 3 : 2
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(code)
  })
