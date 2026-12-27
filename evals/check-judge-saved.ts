import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CallBudget } from './eval-budget'
import { sha256 } from './eval-receipts'
import { judgeInputText } from './status-judge'
import { judgeRuns, judgeSaved } from './status-judge-run'
import { REPLAYS } from './status-replays'
import type { ReplayRun, StepRecord } from './status-report'
import { statusSelection } from './status-selection'

const FACTS = 'Focus now: search\nPieces of work:\n- Search: being worked on now.'

/** A finished run of the first replay with a checkpoint, with a made-up page at each step. */
function savedRun(): ReplayRun {
  const replay = REPLAYS.find(r => r.steps.some(s => s.checkpoint))
  if (!replay) throw new Error('no replay has a checkpoint')
  const steps = replay.steps.map((s, i): StepRecord => {
    const input = { page: `● Search ${i}`, previous: null, facts: FACTS, asked: ['head' as const] }
    const { page, ...rest } = input
    const saved = { ...rest, sha256: sha256(judgeInputText(input)) }
    return {
      label: s.label,
      page,
      calls: [],
      isStatusFailed: false,
      rules: [],
      ...(s.checkpoint ? { judgeInput: saved } : {}),
    }
  })

  return { agent: 'claude', name: replay.name, run: 0, error: null, steps }
}

/** Judging a saved run, up to the first model call: what it refuses, and that a run keeps its results when no call can be made. */
export async function runJudgeSavedChecks(fail: (msg: string) => void, root: string, dir: string): Promise<void> {
  const source = join(dir, 'judge-source.json')
  const run = savedRun()
  const tryWith = async (results: ReplayRun[], ...args: string[]): Promise<string> => {
    writeFileSync(source, JSON.stringify({ suite: 'status', runId: 'r', results }))
    const { values } = statusSelection(['--judge-saved', source, '--dry-run', ...args])
    try {
      return `exit ${await judgeSaved(source, values, root)}`
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }
  const pageChanged = { ...run, steps: run.steps.map(s => ({ ...s, page: `${s.page} edited` })) }
  const stepsChanged = { ...run, steps: run.steps.map(s => ({ ...s, label: `${s.label} moved` })) }
  const log = console.log
  console.log = () => {}
  try {
    const answers: [string, string, string][] = [
      ['a good saved run', await tryWith([run]), 'exit 0'],
      ['an --out over the saved run', await tryWith([run], '--out', source), 'would replace it'],
      ['a page edited after the run', await tryWith([pageChanged]), 'changed after the run'],
      ['a replay with other steps', await tryWith([stepsChanged]), 'has other steps now'],
      ['a replay that is gone', await tryWith([{ ...run, name: 'gone' }]), 'is no longer a replay'],
    ]
    for (const [what, answer, wanted] of answers)
      if (!answer.includes(wanted)) fail(`--judge-saved with ${what} said "${answer}", not "${wanted}"`)
    const kept = await judgeRuns([run], root, new CallBudget(0), () => {})
    const steps = kept.runs[0]?.steps ?? []
    const pages = run.steps.filter(s => s.judgeInput).length
    if (kept.unjudged !== pages) fail(`judging with no calls left ${kept.unjudged} of ${pages} pages unjudged`)
    if (steps.length !== run.steps.length || steps.some((s, i) => s.page !== run.steps[i]?.page))
      fail('judging with no calls lost a finished step')
  } finally {
    console.log = log
  }
  try {
    statusSelection(['--judge-saved', source, '--preflight'])
    fail('--preflight was accepted with --judge-saved, which would call the judge')
  } catch {
    return
  }
}
