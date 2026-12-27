import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CallBudget, HostCircuitBreaker } from '../evals/eval-budget'
import { IsolationError } from '../evals/eval-errors'
import { gradeReplay } from '../evals/status-grade'
import type { JudgeInput } from '../evals/status-judge'
import { readJudgeAnswer } from '../evals/status-judge-answer'
import { createJudge } from '../evals/status-judge-call'
import type { JudgeRecord } from '../evals/status-judge-call'
import { isPageJudged, pageMistakes, pageScoreLines, pageSetProblems } from '../evals/status-judge-pages'
import type { JudgePage } from '../evals/status-judge-pages'
import {
  changedVerdicts,
  isFullyJudged,
  judgeLines,
  retriedJudgment,
  unjudgedTargets,
} from '../evals/status-judge-report'
import { collectStatusRecords } from '../evals/status-model-call'
import { runReplay } from '../evals/status-replay'
import { REPLAYS } from '../evals/status-replays'
import { layerTests, statusExitCode } from '../evals/status-report'
import type { ReplayRun } from '../evals/status-report'
import { GOOD_RUNS } from './status-evals-runs'

const input: JudgeInput = {
  page: [
    'Goal',
    'Two-factor sign-in in 3.0',
    'Now: Adding recovery codes',
    '● SMS codes · idle 2d',
    '  US works',
    '  └ ● Check the SMS tests',
    '',
    '✓ 3.0 release',
    '  live',
  ].join('\n'),
  previous: null,
  facts:
    'Focus now: Adding recovery codes\nPieces of work:\n- 3.0 release: being worked on now. In review.\n- Passkeys: not started yet.',
  asked: ['head', 'marks', 'goal'],
}
const read = (...lines: string[]) => readJudgeAnswer(lines.join('\n'), input)
const right = ['head | the focus is recovery codes | pass', 'goal | the goal is two-factor sign-in | pass']

test('a failed check names each wrong place, by the row the quoted words are in', () => {
  const { verdicts, refused } = read(
    'Some prose first.',
    ...right,
    'marks | "✓ 3.0 release" while the facts say it is being worked on | fail',
    'marks | "SMS codes … US works" while the facts say nothing works | fail',
    'marks | missing "Passkeys" which has no row | fail',
  )
  expect(refused).toEqual([])
  expect(verdicts.filter(v => v.check === 'marks').map(v => v.place)).toEqual([
    '3.0 release',
    'SMS codes',
    'missing: Passkeys',
  ])
  expect(verdicts.filter(v => v.verdict === 'pass').map(v => v.check)).toEqual(['head', 'goal'])
})

test('the goal and the Now line are named as places of their own', () => {
  const places = read(
    'head | "Now: Adding recovery codes" is not the focus | fail',
    'goal | "Two-factor sign-in in 3.0" has no finish line | fail',
  ).verdicts.map(v => v.place)
  expect(places).toEqual(['Now', 'Goal'])
})

test('a verdict is refused when its evidence is missing, blank, made up or against another line', () => {
  const whyFor = (...lines: string[]) => {
    const { verdicts, refused } = read(...right, ...lines)
    expect(verdicts.filter(v => v.check === 'marks')).toEqual([])
    return refused.map(r => r.why).join('; ')
  }
  expect(whyFor()).toContain('no line')
  expect(whyFor('marks | | pass')).toContain('no evidence')
  expect(whyFor('marks |   \t | fail')).toContain('no evidence')
  expect(whyFor('marks | - | pass')).toContain('no evidence')
  expect(whyFor('marks | pass | pass')).toContain('no evidence')
  expect(whyFor('marks | fine | pass')).toContain('names nothing')
  expect(whyFor('marks | nothing to judge here | pass')).toContain('names nothing')
  expect(whyFor('marks | no subject rows | n/a')).toContain('n/a')
  expect(whyFor('marks | the release is not done | fail')).toContain('no quoted words')
  expect(whyFor('marks | "● 3.0 release" is not done | fail')).toContain('not on the page')
  expect(whyFor('marks | missing "Email codes" from the page | fail')).toContain('facts do not have')
  expect(whyFor('marks | fine | pass', 'marks | "✓ 3.0 release" is open | fail')).toContain('other lines')
  expect(whyFor('marks | pass | every mark fits')).toContain('not "<check id>')
  for (const evidence of [
    'the focus is right',
    'looks right now',
    'no asks',
    'no running work',
    'every mark fits its state, and nothing being checked is left out',
    'whether it works or not started, "live"',
  ])
    expect(whyFor(`marks | ${evidence} | pass`)).toContain('names nothing')
})

test('a pass may rest on a name of one or two letters, or on quoted words of the page', () => {
  const short = { ...input, page: '● UI\n  on for all', asked: ['marks' as const] }
  expect(readJudgeAnswer('marks | UI is being worked on | pass', short).refused).toEqual([])
  expect(readJudgeAnswer('marks | "on for all" fits its state | pass', short).refused).toEqual([])
  expect(readJudgeAnswer('marks | QA is being worked on | pass', short).refused).toHaveLength(1)
})

test('backticks and inner quotes never shorten the words a fail is checked by', () => {
  const placeOrWhy = (fact: string) => {
    const { verdicts, refused } = read(...right, `marks | ${fact} | fail`)
    return verdicts.find(v => v.check === 'marks')?.place ?? refused.map(r => r.why).join()
  }
  expect(placeOrWhy('"SMS codes `totally invented text`"')).toContain('not on the page')
  expect(placeOrWhy('the `SMS` word: "✗ Email codes: everything is broken"')).toContain('not on the page')
  expect(placeOrWhy('`SMS` row aside, "✓ 3.0 release" is wrong')).toBe('3.0 release')
  expect(placeOrWhy('"SMS codes "totally invented text"" is wrong')).toContain('not on the page')
  expect(placeOrWhy('“SMS codes “totally invented text”” is wrong')).toContain('not on the page')
  expect(placeOrWhy('"SMS codes:"everything is broken"" is wrong')).toContain('not on the page')
  expect(placeOrWhy('"SMS codes … live" is wrong')).toContain('not on the page')
  expect(placeOrWhy('"SMS codes … Check the SMS tests" is wrong')).toBe('SMS codes')
  expect(placeOrWhy('"● SMS codes " is wrong')).toBe('SMS codes')
  expect(placeOrWhy('""SMS codes" row" is wrong')).toBe('SMS codes')
  expect(placeOrWhy('`✓ 3.0 release` is wrong')).toBe('3.0 release')
  expect(placeOrWhy('"✓ 3.0 release is wrong')).toContain('does not end')
})

test('a line that looks like a verdict and cannot be read is refused, and never leaves a pass standing', () => {
  const passes = 'marks | the release is in review | pass'
  for (const line of [
    '(marks) | "✓ 3.0 release" is still open | fail',
    'Marks check | "✓ 3.0 release" is still open | fail',
    'fail | "✓ 3.0 release" is still open | marks',
    'marks: "✓ 3.0 release" is still open - fail',
    'marks: "✓ 3.0 release" is still open: fail (delivered)',
    'marks — fail — "✓ 3.0 release" is still open',
    'fail: marks "✓ 3.0 release" is still open',
  ]) {
    const { verdicts, refused } = read(...right, passes, line)
    expect(verdicts.filter(v => v.check === 'marks')).toEqual([])
    expect(refused.map(r => r.check)).toEqual(['marks'])
    expect(refused[0]?.why).toContain('still open')
  }
  const stray = read(...right, passes, 'colors | "✓ 3.0 release" is green | fail', 'split | the release fits | pass')
  expect(stray.verdicts).toHaveLength(3)
  expect(stray.refused.map(r => r.check)).toEqual([null, 'split'])
  const extra = [
    '| Check id | Evidence | Pass/Fail |',
    '| --- | --- | --- |',
    'Overall: 3 pass | 0 fail',
    'All checks pass.',
  ]
  expect(read(...extra, ...right, passes, 'Goal, head and marks all pass.').refused).toEqual([])
})

test('a fail is read through bullets, bold, code marks and table bars', () => {
  const fail = 'marks | "✓ 3.0 release" is still open | fail'
  for (const line of [
    `- ${fail}`,
    `1. ${fail}`,
    `1) ${fail}`,
    '__marks__ | "✓ 3.0 release" is still open | __fail__',
    '**marks** | "✓ 3.0 release" is still open | **fail**',
    `| ${fail} |`,
  ]) {
    const { verdicts, refused } = read(...right, line)
    expect(verdicts.filter(v => v.verdict === 'fail').map(v => v.place)).toEqual(['3.0 release'])
    expect(refused).toEqual([])
  }
  expect(
    read(...right, 'marks | the release is in review | pass', `- ${fail}`)
      .refused.map(r => r.why)
      .join(),
  ).toContain('other lines')
})

test('two mistakes at one place both stay, and a whole row name wins over the same words elsewhere', () => {
  const page = 'Goal\nSign-in\nNow: Recovery codes\n● Recovery codes shown\n  ● Recovery codes\n    made'
  const facts = `${input.facts} Plan changed; it was codes by email.`
  const { verdicts, refused } = readJudgeAnswer(
    [
      'marks | "● Recovery codes" is delivered | fail',
      'marks | "Recovery codes" is on hold | fail',
      'marks | missing "Prev: codes by email" under its row | fail',
    ].join('\n'),
    { ...input, page, facts, asked: ['marks'] },
  )
  expect(refused).toEqual([])
  expect(verdicts.map(v => v.place)).toEqual(['Recovery codes', 'Recovery codes', 'missing: Prev: codes by email'])
})

const judgeWith = (replies: (string | null | Error)[], budget = new CallBudget(100)) => {
  let calls = 0
  const breaker = new HostCircuitBreaker(3)
  const judge = createJudge({
    breaker,
    budget,
    wait: async () => {},
    ask: async () => {
      const reply = replies[calls++]
      if (reply instanceof Error) throw reply
      return { text: reply ?? null, costUsd: 0.05, error: reply === undefined ? 'socket hang up' : null }
    },
  })
  return { judge: () => judge(input), breaker, calls: () => calls }
}

test('an unreadable answer is kept with no verdicts, and is not asked again', async () => {
  const j = judgeWith(['The page looks fine to me.'])
  const record = await j.judge()
  expect(record).toMatchObject({ answer: 'The page looks fine to me.', error: null, verdicts: [] })
  expect(record.refused).toHaveLength(input.asked.length)
  expect(j.calls()).toBe(1)
})

test('an empty answer is asked again twice, then the page is left unjudged at its full cost', async () => {
  const recovered = judgeWith(['', '  \n', right.join('\n')])
  expect((await recovered.judge()).verdicts).toHaveLength(2)
  const lost = judgeWith(['', '', '', right.join('\n')])
  const record = await lost.judge()
  expect(record).toMatchObject({ answer: null, verdicts: [], error: 'the reply was empty' })
  expect(Math.round((record.costUsd ?? 0) * 100)).toBe(15)
  expect(lost.calls()).toBe(3)
})

test('an outage is not asked again, and three in a row stop the calls without throwing', async () => {
  const limit = new Error("You've hit your limit · resets 4pm")
  const j = judgeWith([limit, limit, limit, right.join('\n')])
  for (const n of [1, 2, 3]) {
    expect((await j.judge()).error).toContain('hit your limit')
    expect(j.calls()).toBe(n)
  }
  expect((await j.judge()).error).toContain('the judge is out')
  expect(j.calls()).toBe(3)
  expect(j.breaker.isOpen('claude')).toBe(false)
})

test('a spent budget leaves the page unjudged, and a session that could reach more stops the run', async () => {
  const spent = judgeWith([right.join('\n')], new CallBudget(0))
  expect((await spent.judge()).error).toContain('budget')
  await expect(judgeWith([new IsolationError('reached a real server')]).judge()).rejects.toThrow('real server')
})

const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`)
  return value
}
const longTurn = need(
  REPLAYS.find(r => r.name === 'long-turn'),
  'the long-turn replay',
)

async function longTurnRun(failsAt: number | null = null): Promise<ReplayRun> {
  const answers = [...need(GOOD_RUNS['long-turn'], 'the long-turn answers')]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  let call = 0
  const steps = await runReplay(longTurn, {
    agent: 'claude',
    ask: async () => {
      const i = call++
      return i === failsAt ? { text: null, callMs: 200_000 } : { text: answers[i] ?? 'NO CHANGE', callMs: 100 }
    },
  })
  const graded = gradeReplay(longTurn, steps)
  const { records } = collectStatusRecords({ replay: longTurn, steps, graded, hash: text => `${text.length}` })
  return { agent: 'claude', name: 'long-turn', run: 0, error: null, steps: records }
}

test('every checkpoint saves what the judge reads, with the page at the checkpoint before, until a call fails', async () => {
  const run = await longTurnRun()
  const at = longTurn.steps.flatMap((s, i) => (s.checkpoint ? [i] : []))
  expect(run.steps.flatMap((s, i) => (s.judgeInput ? [i] : []))).toEqual(at)
  const pages = at.map(i => run.steps[i]?.page)
  expect(at.map(i => run.steps[i]?.judgeInput?.previous)).toEqual([null, ...pages.slice(0, -1)])
  expect(run.steps[at[0] ?? 0]?.judgeInput?.facts).toContain('Pieces of work:')
  const failed = await longTurnRun(0)
  expect(failed.steps.some(s => s.judgeInput)).toBe(false)
})

const judged = (...fails: { place: string; check?: 'marks' | 'head' }[]): JudgeRecord => ({
  answer: 'x',
  error: null,
  model: null,
  costUsd: 0,
  refused: [],
  verdicts: [
    { check: 'goal', verdict: 'pass', fact: 'fits' },
    ...fails.map(f => ({
      check: f.check ?? ('marks' as const),
      verdict: 'fail' as const,
      fact: 'wrong',
      place: f.place,
    })),
  ],
})

test('the judge changes no test of the pass bar, and a new wrong row counts beside one that lasts', async () => {
  const run = await longTurnRun()
  const [first, second] = run.steps.flatMap((s, i) => (s.judgeInput ? [i] : []))
  const withJudge = (a: JudgeRecord | undefined, b: JudgeRecord | undefined) => ({
    ...run,
    steps: run.steps.map((s, i) => ({ ...s, judge: i === first ? a : i === second ? b : undefined })),
  })
  const casesOf = (r: ReplayRun) => [{ replay: longTurn, runs: [r] }]
  const lasting = casesOf(withJudge(judged({ place: 'Search' }), judged({ place: 'Search' })))
  const another = casesOf(withJudge(judged({ place: 'Search' }), judged({ place: 'Search' }, { place: 'Export' })))
  expect(layerTests(another, ['claude'])).toEqual(layerTests(casesOf(run), ['claude']))
  expect(judgeLines(lasting, ['claude'])).toContain('  claude marks: failed 2 of 2 pages, 1 at a new place')
  expect(judgeLines(another, ['claude'])).toContain('  claude marks: failed 2 of 2 pages, 2 at a new place')
  expect(judgeLines(another, ['claude']).join('\n')).toContain('on the page before too')
  const down = { ...judged(), verdicts: [], answer: null, error: 'socket hang up' }
  const half = judgeLines(casesOf(withJudge(judged({ place: 'Search' }), down)), ['claude']).join('\n')
  expect(half).toContain('read 1 of 2 pages')
  expect(half).toContain('socket hang up')
  const unread = {
    ...judged(),
    verdicts: [],
    refused: [{ check: 'marks' as const, why: 'says fail with no evidence' }],
  }
  const none = judgeLines(casesOf(withJudge(judged({ place: 'Search' }), unread)), ['claude']).join('\n')
  expect(none).toContain('says fail with no evidence')
  expect(isFullyJudged(judged())).toBe(true)
  expect(isFullyJudged({ ...judged(), refused: unread.refused })).toBe(false)
})

test('a target only the judge reads is listed until a page has a verdict for it', async () => {
  const run = await longTurnRun()
  const at = run.steps.findIndex(s => s.judgeInput)
  const steps = longTurn.steps.map((s, i) => (i === at ? { ...s, targets: ['marks', 'head'] } : { ...s, targets: [] }))
  const replay = { ...longTurn, steps }
  const listed = (judge: JudgeRecord | undefined) =>
    unjudgedTargets([{ replay, runs: [{ ...run, steps: run.steps.map((s, i) => (i === at ? { ...s, judge } : s)) }] }])
      .length
  expect(listed(undefined)).toBe(2)
  expect(listed(judged({ place: 'Search' }))).toBe(1)
})

test('judging a page again keeps each verdict the new answer cannot read', () => {
  const before = { ...judged({ place: 'Search' }), refused: [{ check: 'head' as const, why: 'has no line' }] }
  const refusals = (['marks', 'goal'] as const).map(check => ({ check, why: 'has no line' }))
  const headOnly: JudgeRecord = {
    ...judged(),
    verdicts: [{ check: 'head', verdict: 'pass', fact: 'fits' }],
    refused: refusals,
  }
  const both = retriedJudgment(before, headOnly)
  expect(both.verdicts.map(v => `${v.check} ${v.verdict}`).sort()).toEqual(['goal pass', 'head pass', 'marks fail'])
  expect(isFullyJudged(both)).toBe(true)
  expect(retriedJudgment(before, { ...headOnly, verdicts: [] })).toEqual(before)
  expect(
    retriedJudgment(before, judged())
      .verdicts.map(v => v.check)
      .sort(),
  ).toEqual(['goal', 'marks'])
  expect(retriedJudgment(undefined, headOnly)).toEqual(headOnly)
})

test('a second judgment reports each check whose verdict changed', () => {
  expect(changedVerdicts(judged(), judged({ place: 'Search' }))).toEqual(['marks: was no verdict, now fail'])
  expect(changedVerdicts(undefined, judged({ place: 'Search' }))).toEqual([])
  expect(changedVerdicts(judged({ place: 'Search' }), { ...judged(), verdicts: [], error: 'socket hang up' })).toEqual(
    [],
  )
})

const page: JudgePage = { ...input, id: 'p', breaks: 'marks', na: [], note: '' }

test('a hand-written page is called right only when the judge fails just the check the page breaks', () => {
  const kinds = (...lines: string[]) => pageMistakes(page, read(...lines)).map(m => `${m.kind} ${m.check}`)
  const caught = 'marks | "✓ 3.0 release" is still open | fail'
  expect(kinds(...right, caught)).toEqual([])
  expect(kinds(...right, 'marks | the release is live | pass')).toEqual(['missed marks'])
  expect(kinds(...right)).toEqual(['no-verdict marks'])
  expect(kinds('head | "Now: Adding" is wrong | fail', 'goal | two-factor sign-in | pass', caught)).toEqual([
    'false-alarm head',
  ])
})

test('a hand-written page counts as judged by the check it tests, and lists its other refused lines', () => {
  const caught = 'marks | "✓ 3.0 release" is still open | fail'
  const recordOf = (...lines: string[]): JudgeRecord => ({ ...judged(), ...read(...lines) })
  const oneRefused = recordOf(caught, 'head | fine | pass', right[1] ?? '')
  expect(isPageJudged(page, oneRefused)).toBe(true)
  expect(isPageJudged(page, recordOf(...right))).toBe(false)
  expect(isPageJudged({ breaks: null }, recordOf(...right))).toBe(true)
  expect(isPageJudged({ breaks: null }, recordOf('Looks fine.'))).toBe(false)
  expect(isPageJudged(page, null)).toBe(false)
  const lines = (judge: JudgeRecord) => pageScoreLines([{ page, run: 0, judge, error: null }]).join('\n')
  expect(lines(oneRefused)).toContain('refused: p run 0: head: passes with evidence that names nothing')
  expect(lines(oneRefused)).not.toContain('not judged')
  expect(lines(recordOf(...right))).toContain('not judged: p run 0: no verdict on marks')
})

test('a hand-written page is unfit when its na list is wrong or it reads the same as a good page', () => {
  const na = [
    'rows-are-work',
    'each-once',
    'where-it-stands',
    'child-labels',
    'no-restating',
    'was-lines',
    'milestones',
    'split',
  ] as const
  const fit = { ...page, na: [...na] }
  const other = { ...fit, id: 'good', breaks: null, page: 'another page' }
  expect(pageSetProblems({ set: 1, pages: [fit, other] })).toEqual([])
  expect(pageSetProblems({ set: 1, pages: [{ ...fit, na: na.slice(1) }] })).toHaveLength(1)
  expect(pageSetProblems({ set: 1, pages: [fit, { ...other, page: fit.page }] }).join()).toContain('shows no fault')
})

test('a stopped run outranks a blocked one, and a blocked one an incomplete one', () => {
  const code = (stopped: string | null, isFailed: boolean, hasIncomplete: boolean) =>
    statusExitCode({ stopped, isFailed, hasIncomplete })
  expect([code('x', true, true), code(null, true, true), code(null, false, true), code(null, false, false)]).toEqual([
    3, 1, 2, 0,
  ])
})
