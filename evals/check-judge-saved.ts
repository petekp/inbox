import { existsSync, linkSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CallBudget } from './eval-budget'
import { sha256 } from './eval-receipts'
import { judgeInputText } from './status-judge'
import type { JudgeRecord } from './status-judge-call'
import { judgeHandWritten, judgeRuns, judgeSaved } from './status-judge-run'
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

const record = (verdicts: JudgeRecord['verdicts']): JudgeRecord => ({
  answer: 'x',
  error: null,
  model: null,
  costUsd: 0,
  refused: [],
  verdicts,
})
const PASSED = record([{ check: 'head', verdict: 'pass', fact: 'the focus is search' }])
const UNREAD = record([])

/** Judging a saved run, up to the first model call: what it refuses, and that a run keeps its results when no call can be made. */
export async function runJudgeSavedChecks(fail: (msg: string) => void, root: string, dir: string): Promise<void> {
  const source = join(dir, 'judge-source.json')
  const run = savedRun()
  const printed: string[] = []
  const tryOn = async (path: string, ...args: string[]): Promise<string> => {
    const { values } = statusSelection(['--judge-saved', path, '--dry-run', ...args])
    printed.length = 0
    try {
      return `exit ${await judgeSaved(path, values, root)}, ${/planned calls: \d+/.exec(printed.join('\n'))?.[0]}`
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }
  const tryWith = async (results: ReplayRun[], ...args: string[]): Promise<string> => {
    writeFileSync(source, JSON.stringify({ suite: 'status', runId: 'r', results }))
    return tryOn(source, ...args)
  }
  const at = run.steps.flatMap((s, step) => (s.judgeInput ? [step] : []))
  /** Writes the results file of judging the first `judges.length` pages of the run in `from`. */
  const judgedFile = (name: string, from: { path: string; runId: string }, isRetry: boolean, judges: JudgeRecord[]) => {
    const { agent, name: replay } = run
    const results = judges.map((judge, i) => ({ agent, name: replay, run: 0, page: { step: at[i] }, judge }))
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify({ suite: 'status-judge', runId: name, source: { ...from, isRetry }, results }))
    return path
  }
  const pageChanged = { ...run, steps: run.steps.map(s => ({ ...s, page: `${s.page} edited` })) }
  const stepsChanged = { ...run, steps: run.steps.map(s => ({ ...s, label: `${s.label} moved` })) }
  const log = console.log
  console.log = (line: unknown) => void printed.push(String(line))
  try {
    const answers: [string, string, string][] = [
      ['a good saved run', await tryWith([run]), 'exit 0'],
      ['an --out over the saved run', await tryWith([run], '--out', source), 'would replace it'],
      ['a page edited after the run', await tryWith([pageChanged]), 'changed after the run'],
      ['a replay with other steps', await tryWith([stepsChanged]), 'has other steps now'],
      ['a replay that is gone', await tryWith([{ ...run, name: 'gone' }]), 'is no longer a replay'],
    ]
    await tryWith([run])
    const [link, hardLink, otherCase] = [join(dir, 'link.json'), join(dir, 'hard.json'), join(dir, 'JUDGE-SOURCE.json')]
    symlinkSync(source, link)
    linkSync(source, hardLink)
    const first = judgedFile('first.json', { path: source, runId: 'r' }, false, [PASSED])
    const retried = judgedFile('retried.json', { path: first, runId: 'first.json' }, true, [UNREAD])
    const again = judgedFile('again.json', { path: first, runId: 'first.json' }, false, [UNREAD])
    const moved = judgedFile('moved.json', { path: source, runId: 'another' }, false, [PASSED])
    const handWritten = join(dir, 'hand-written.json')
    writeFileSync(handWritten, JSON.stringify({ suite: 'status-judge', runId: 'h', results: [] }))
    const all = at.length
    answers.push(
      ['an --out that links to the saved run', await tryOn(source, '--out', link), 'would replace it'],
      ['a saved run read through a link to --out', await tryOn(link, '--out', source), 'would replace it'],
      ['an --out hard-linked to the saved run', await tryOn(source, '--out', hardLink), 'would replace it'],
      ['an --out over the run behind a judged file', await tryOn(first, '--out', source), 'would replace it'],
      ['a new --out', await tryOn(source, '--out', join(dir, 'new.json')), `planned calls: ${all}`],
      ['--unjudged on a run with no judgment', await tryOn(source, '--unjudged'), `planned calls: ${all}`],
      ['--unjudged on a judged file', await tryOn(first, '--unjudged'), `planned calls: ${all - 1}`],
      ['a judged file and no --unjudged', await tryOn(first), `planned calls: ${all}`],
      ['--unjudged after a retry with no verdict', await tryOn(retried, '--unjudged'), `planned calls: ${all - 1}`],
      ['--unjudged after judging all again', await tryOn(again, '--unjudged'), `planned calls: ${all}`],
      ['a judged file whose run changed', await tryOn(moved, '--unjudged'), 'judged another run'],
      ['a hand-written pages file', await tryOn(handWritten), 'is not the results file'],
    )
    const folder = join(root, 'evals', 'judge-pages')
    for (const read of [join('set-1', 's1-good-1.json'), join('scenarios', 'quill-search.txt')]) {
      const { values } = statusSelection(['--judge-pages', folder, '--dry-run', '--out', join(folder, read)])
      const refusal = await judgeHandWritten(folder, values, root).then(String, (e: Error) => e.message)
      if (!refusal.includes('would replace it')) fail(`--judge-pages with --out over ${read} said "${refusal}"`)
    }
    if (existsSync(otherCase))
      answers.push(['an --out in other letter case', await tryOn(source, '--out', otherCase), 'would replace it'])
    if (!readFileSync(source, 'utf8').includes('"status"')) fail('--judge-saved changed the file it read')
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
