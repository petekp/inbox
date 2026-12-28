import { JUDGE_CHECKS } from './status-judge'
import type { JudgeCheckId } from './status-judge'
import type { JudgeVerdict } from './status-judge-answer'
import type { JudgeRecord } from './status-judge-call'
import type { Agent } from './model-agents'
import type { Replay } from './status-replay'
import { isJudgeOnly, stepName, untilAt } from './status-report'
import type { GradedCase, ReplayRun } from './status-report'

/** A checkpoint's page the judge was meant to read, with the last page before it in the run that has verdicts. */
type JudgedPage = {
  replay: Replay
  run: ReplayRun
  at: number
  judge: JudgeRecord | undefined
  before: JudgeRecord | undefined
}

/** Whether `judge` holds a verdict on the page. A failed call and an answer nobody could read leave none. */
export const isJudged = (judge: Pick<JudgeRecord, 'verdicts'> | undefined): boolean =>
  judge !== undefined && judge.verdicts.length > 0

/** Whether every check asked of the page has a verdict, with no line refused. */
export const isFullyJudged = (judge: Pick<JudgeRecord, 'verdicts' | 'refused'> | undefined): boolean =>
  judge !== undefined && isJudged(judge) && judge.refused.length === 0

/**
 * A page's judgment after it was judged again for the checks it had no verdict on. Each check keeps its old verdicts when
 * the new answer gives none it can read.
 */
export function retriedJudgment(before: JudgeRecord | undefined, now: JudgeRecord): JudgeRecord {
  if (!before || !isJudged(before)) return now
  if (!isJudged(now)) return before
  const isRead = (judge: JudgeRecord, check: JudgeCheckId) =>
    judge.verdicts.some(v => v.check === check) && !judge.refused.some(r => r.check === check)
  const from = (check: JudgeCheckId) => (isRead(now, check) || !isRead(before, check) ? now : before)

  return {
    ...now,
    verdicts: JUDGE_CHECKS.flatMap(({ id }) => from(id).verdicts.filter(v => v.check === id)),
    refused: [
      ...JUDGE_CHECKS.flatMap(({ id }) => from(id).refused.filter(r => r.check === id)),
      ...now.refused.filter(r => r.check === null),
    ],
  }
}

function judgedPages(cases: GradedCase[]): JudgedPage[] {
  return cases.flatMap(({ replay, runs }) =>
    runs.flatMap(run => {
      const checkpoints = run.steps.flatMap((s, at) => (s.judgeInput ? [{ at, judge: s.judge }] : []))
      return checkpoints.map(({ at, judge }, n) => ({
        replay,
        run,
        at,
        judge,
        before: checkpoints
          .slice(0, n)
          .filter(c => isJudged(c.judge))
          .at(-1)?.judge,
      }))
    }),
  )
}

const failsOf = (judge: JudgeRecord | undefined): JudgeVerdict[] =>
  (judge?.verdicts ?? []).filter(v => v.verdict === 'fail')

/** Whether the same check failed at the same place on the page before. What is wrong there may have changed. */
const isCarried = (p: JudgedPage, v: JudgeVerdict) =>
  failsOf(p.before).some(b => b.check === v.check && b.place === v.place)

const whereOf = (p: JudgedPage) => `${p.run.agent} ${p.replay.name} run ${p.run.run} ${stepName(p.replay, p.at)}`

const isTarget = (p: JudgedPage, check: string) => p.replay.steps[p.at]?.targets?.includes(check) ?? false

function wrongLine(p: JudgedPage, v: JudgeVerdict): string {
  const until = untilAt(p.replay, p.at, v.check)
  const notes = [
    ...(isTarget(p, v.check) ? ['the step was written for this check'] : []),
    ...(until ? [`expected until ${until}`] : []),
    ...(isCarried(p, v) ? ['it failed there on the page before too'] : []),
  ]

  return `  ${v.check}, ${v.place ?? 'the page'}: ${v.fact} [${whereOf(p)}${notes.length > 0 ? `; ${notes.join('; ')}` : ''}]`
}

/** Each check's count of pages it failed, and of those where it failed at a place it passed on the page before. */
function countLines(pages: JudgedPage[], agents: Agent[]): string[] {
  return agents.flatMap(agent =>
    JUDGE_CHECKS.flatMap(({ id }) => {
      const read = pages.filter(p => p.run.agent === agent && p.judge?.verdicts.some(v => v.check === id))
      const failsAt = (p: JudgedPage) => failsOf(p.judge).filter(v => v.check === id)
      const wrong = read.filter(p => failsAt(p).length > 0)
      const isNew = wrong.filter(p => failsAt(p).some(v => !isCarried(p, v)))

      return wrong.length === 0
        ? []
        : [`  ${agent} ${id}: failed ${wrong.length} of ${read.length} pages, ${isNew.length} at a new place`]
    }),
  )
}

/** The judge checks a step waits on with `until` that no run failed, so the change it waits on may have landed. */
function staleUntils(pages: JudgedPage[]): string[] {
  const waiting = pages.flatMap(p =>
    Object.keys(p.replay.steps[p.at]?.until ?? {})
      .filter(isJudgeOnly)
      .map(check => ({ name: `${check} at ${p.replay.name} ${stepName(p.replay, p.at)}`, check, judge: p.judge })),
  )
  const read = waiting.filter(w => w.judge?.verdicts.some(v => v.check === w.check))
  const failing = new Set(read.filter(w => failsOf(w.judge).some(v => v.check === w.check)).map(w => w.name))

  return [...new Set(read.map(w => w.name))].filter(name => !failing.has(name))
}

/**
 * What the judge said, for a person to read: how many pages each check failed, then every wrong
 * statement with its evidence, then the verdicts code refused and the pages with none. It blocks nothing.
 */
export function judgeLines(cases: GradedCase[], agents: Agent[]): string[] {
  const pages = judgedPages(cases)
  const read = pages.filter(p => isJudged(p.judge))
  const wrong = read.flatMap(p => failsOf(p.judge).map(v => wrongLine(p, v)))
  const refused = pages.flatMap(p =>
    (p.judge?.refused ?? []).map(r => `  ${r.check ?? 'no check named'}: ${r.why} [${whereOf(p)}]`),
  )
  const missed = pages.filter(p => !isJudged(p.judge))
  const stale = staleUntils(pages)
  const whyMissed = (judge: JudgeRecord | undefined) =>
    judge === undefined ? 'not tried' : (judge.error ?? 'every verdict was refused')

  return [
    `The judge read ${read.length} of ${pages.length} pages. It advises, and blocks nothing.`,
    ...countLines(read, agents),
    ...(wrong.length > 0 ? [`Wrong on the page, as the judge reads it: ${wrong.length}`, ...wrong] : []),
    ...(refused.length > 0 ? [`Verdicts refused: ${refused.length}`, ...refused] : []),
    ...(stale.length > 0 ? [`passed in every run, so its until may be stale: ${stale.join('; ')}`] : []),
    ...(missed.length > 0
      ? [`Not judged: ${missed.length} pages`, ...missed.map(p => `  ${whereOf(p)}: ${whyMissed(p.judge)}`)]
      : []),
  ]
}

/** The judge checks that steps target and no page has a verdict for. */
export function unjudgedTargets(cases: GradedCase[]): string[] {
  return cases.flatMap(({ replay, runs }) =>
    replay.steps.flatMap((step, i) =>
      (step.targets ?? [])
        .filter(isJudgeOnly)
        .filter(t => !runs.some(r => r.steps[i]?.judge?.verdicts.some(v => v.check === t)))
        .map(t => `${replay.name} ${stepName(replay, i)} ${t}`),
    ),
  )
}

/** How a page's verdicts differ between two judgments of it, by check. */
export function changedVerdicts(before: JudgeRecord | undefined, after: JudgeRecord): string[] {
  if (before === undefined || !isJudged(before) || !isJudged(after)) return []
  const verdictOf = (judge: JudgeRecord, check: JudgeCheckId) => {
    const mine = judge.verdicts.filter(v => v.check === check)
    if (mine.length === 0) return 'no verdict'
    return mine.some(v => v.verdict === 'fail') ? 'fail' : 'pass'
  }

  return JUDGE_CHECKS.flatMap(({ id }) => {
    const [was, is] = [verdictOf(before, id), verdictOf(after, id)]
    return was === is ? [] : [`${id}: was ${was}, now ${is}`]
  })
}
