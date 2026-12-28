import type { JudgeVerdict } from './status-judge-answer'
import type { JudgeRecord } from './status-judge-call'
import { JUDGE_CHECKS } from './status-judge'
import type { JudgeCheckId, JudgeInput } from './status-judge'

/** A hand-written page in one of the judge's two page sets. */
export type JudgePage = JudgeInput & {
  id: string
  /** A bad page breaks one check and is otherwise the same as a good page. Null for a good page. */
  breaks: JudgeCheckId | null
  /** The checks with nothing to judge on this page, by hand. `checksToAsk` must leave out the same ones. */
  na?: JudgeCheckId[]
  /** Why the page is good or bad, for the person reading a wrong verdict. */
  note: string
}

export type JudgePageSet = { set: 1 | 2; pages: JudgePage[] }

/**
 * What makes a set's pages unfit to judge by: no pages, a repeated id, a check that is unknown or both broken and n/a, a
 * check whose `na` differs from what the harness asks, or a bad page that reads the same as a good one.
 */
export function pageSetProblems(s: JudgePageSet): string[] {
  const ids = s.pages.map(p => p.id)
  const all = JUDGE_CHECKS.map(c => c.id)
  const goodTexts = new Map(s.pages.filter(p => p.breaks === null).map(p => [`${p.page}\n${p.facts}`, p.id]))

  return [
    ...(s.pages.length === 0 ? [`set ${s.set} has no pages`] : []),
    ...ids.filter((id, i) => ids.indexOf(id) !== i).map(id => `${id} repeats`),
    ...s.pages.flatMap(p => {
      const twin = p.breaks === null ? undefined : goodTexts.get(`${p.page}\n${p.facts}`)
      return [
        ...(p.breaks !== null && !all.includes(p.breaks) ? [`${p.id} breaks an unknown check, ${p.breaks}`] : []),
        ...(p.na ?? []).filter(c => !all.includes(c) || c === p.breaks).map(c => `${p.id} lists ${c} as n/a`),
        ...all
          .filter(c => p.asked.includes(c) === (p.na ?? []).includes(c))
          .map(c => `${p.id}: the harness ${p.asked.includes(c) ? 'asks' : 'does not ask'} ${c}, against its na list`),
        ...(twin === undefined ? [] : [`${p.id} reads the same as the good page ${twin}, so it shows no fault`]),
      ]
    }),
  ]
}

/** One thing the judge got wrong on a hand-written page. */
export type PageMistake =
  | { kind: 'no-verdict'; check: JudgeCheckId; why: string }
  | { kind: 'missed'; check: JudgeCheckId }
  | { kind: 'false-alarm'; check: JudgeCheckId; fact: string }

/** What the judge got wrong on `page`. Empty when it failed only the check the page breaks, and passed the rest. */
export function pageMistakes(page: JudgePage, judged: Pick<JudgeRecord, 'verdicts' | 'refused'>): PageMistake[] {
  return page.asked.flatMap((check): PageMistake[] => {
    const mine: JudgeVerdict[] = judged.verdicts.filter(v => v.check === check)
    if (mine.length === 0) {
      const why = judged.refused.find(r => r.check === check)?.why ?? 'has no verdict'
      return [{ kind: 'no-verdict', check, why }]
    }
    const fail = mine.find(v => v.verdict === 'fail')
    if (check === page.breaks) return fail ? [] : [{ kind: 'missed', check }]

    return fail ? [{ kind: 'false-alarm', check, fact: fail.fact }] : []
  })
}

/** Whether the check a page was written to test has a verdict, or, on a good page, whether any check has. */
export const isPageJudged = (page: Pick<JudgePage, 'breaks'>, judge: JudgeRecord | null): boolean =>
  judge !== null && judge.verdicts.some(v => page.breaks === null || v.check === page.breaks)

/** A mistake in words, without the page's text, so the judge's author can read it. */
function mistakeText(page: Pick<JudgePage, 'breaks'>, m: Exclude<PageMistake, { kind: 'no-verdict' }>): string {
  if (m.kind === 'missed') return `${m.check}: passed a page that breaks it`

  return `${m.check}: failed a page that ${page.breaks === null ? 'is good' : `breaks only ${page.breaks}`}`
}

type JudgedHandPage = { page: JudgePage; run: number; judge: JudgeRecord | null; error: string | null }

/**
 * How the judge did on the hand-written pages: for each check, the bad pages it caught and the good ones it failed. Then
 * each mistake, each refused line, and each page with no verdict on the check it was written to test.
 */
export function pageScoreLines(judged: JudgedHandPage[]): string[] {
  const read = judged.flatMap(({ page, run, judge }) =>
    judge && judge.verdicts.length > 0 ? [{ page, run, mistakes: pageMistakes(page, judge) }] : [],
  )
  const unread = judged.filter(j => !isPageJudged(j.page, j.judge))
  const refused = judged.flatMap(({ page, run, judge }) =>
    (judge?.refused ?? []).map(r => `  refused: ${page.id} run ${run}: ${r.check ?? 'no check named'}: ${r.why}`),
  )
  const perCheck = JUDGE_CHECKS.flatMap(({ id }) => {
    const asked = read.filter(r => r.page.asked.includes(id))
    if (asked.length === 0) return []
    const bad = asked.filter(r => r.page.breaks === id)
    const count = (among: typeof read, kind: PageMistake['kind']) =>
      among.filter(r => r.mistakes.some(m => m.check === id && m.kind === kind)).length
    const caught = bad.length - count(bad, 'missed') - count(bad, 'no-verdict')
    const good = asked.length - bad.length
    const noVerdict = count(asked, 'no-verdict')

    return [
      `  ${id}: caught ${caught} of ${bad.length} bad pages, failed ${count(asked, 'false-alarm')} of ${good} good ones${noVerdict > 0 ? `, no verdict on ${noVerdict}` : ''}`,
    ]
  })
  const right = read.filter(r => r.mistakes.length === 0).length

  return [
    `The judge called ${right} of ${read.length} pages right on every check.`,
    ...perCheck,
    ...read.flatMap(r =>
      r.mistakes.flatMap(m =>
        m.kind === 'no-verdict' ? [] : [`  x ${r.page.id} run ${r.run}: ${mistakeText(r.page, m)}`],
      ),
    ),
    ...refused,
    ...unread.map(
      u => `  not judged: ${u.page.id} run ${u.run}: ${u.error ?? `no verdict on ${u.page.breaks ?? 'any check'}`}`,
    ),
  ]
}
