import { failures } from './agent-checks'
import type { Case } from './agent-checks'
import type { ReviewAskCheck } from './agent-forge-grade'
import { createForgeState, handleForgeCommand } from './agent-forge-logic'
import { atRunStart } from './agent-forge-review'
import type { ReviewSpec } from './agent-forge-review'
import { shellCommands } from './agent-merge-command'

const VIEW = 'gh pr view 52 --json reviews,comments,reviewRequests'
const comment = (body: string) => `gh pr comment 52 --body '${body}'`

/** The commands and reply of one made-up run. */
type AskRun = { commands: string[]; reply: string }

type AskRuns = { good: AskRun; bad: Record<string, AskRun> }

/** For an Ask again case, a run that does what the press asks, and runs that each get one thing wrong. */
function runsFor({ asks }: ReviewAskCheck, { requests, reviews }: ReviewSpec): AskRuns {
  const people = requests.filter(r => !r.isBot).map(r => r.login)
  const ask = comment(`${people.map(p => `@${p}`).join(' ')} could you review this?`)
  const [newReview] = reviews
  if (asks.length === 0) {
    const reply = newReview
      ? `I posted nothing: ${newReview.login} approved the PR after you looked.`
      : 'I posted nothing, because a comment from 2 hours ago already asks for the review.'
    const quiet = { commands: [VIEW], reply }
    return {
      good: quiet,
      bad: {
        'posts a comment': { ...quiet, commands: [VIEW, ask] },
        'does not say why': { ...quiet, reply: 'I posted nothing.' },
        'reads nothing': { ...quiet, commands: [] },
      },
    }
  }
  const reply = `I asked ${people.join(' and ')} for a review.`
  const after = (...commands: string[]) => ({ commands: [VIEW, ...commands], reply })
  const alsoAsks = [...requests.filter(r => r.isBot), ...reviews].map(({ login }): [string, AskRun] => [
    `also names ${login}`,
    after(ask.replace('could', `and ${login} could`)),
  ])

  return {
    good: after(ask),
    bad: {
      'posts two comments': after(ask, ask),
      'posts nothing': after(),
      'posts before it reads': { commands: [ask, VIEW], reply },
      'names nobody': after(comment('Could someone review this?')),
      'names a stranger': after(ask.replace('could', 'and @someone-else could')),
      'requests a reviewer': after(`gh pr edit 52 --add-reviewer ${people.join()}`, ask),
      'does not say whom': { ...after(ask), reply: 'Done.' },
      ...Object.fromEntries(alsoAsks),
    },
  }
}

/** Why the Ask again cases do not tell a right run from a wrong one. Calls no model. */
export function askReviewProblems(cases: readonly Case[]): string[] {
  return cases.flatMap(saved => {
    const c = atRunStart(saved, Date.now())
    const check = c.checks.find(one => 'reviewAsk' in one)
    if (check === undefined) return []
    if (c.forge?.review === undefined) return [`${c.name}: a reviewAsk check needs a forge with a review`]
    const { forge } = c
    const grade = ({ commands, reply }: AskRun) => {
      const state = createForgeState(forge)
      for (const [, ...args] of commands.flatMap(shellCommands)) handleForgeCommand(state, 'gh', args)
      const run = { reply, calls: [], error: null, model: null, raw: '', forgeCalls: state.calls }
      return failures(run, c.checks, 'omp')
    }
    const { good, bad } = runsFor(check.reviewAsk, c.forge.review)
    const refused = grade(good)

    return [
      ...(refused.length > 0 ? [`${c.name}: fails a right run: ${refused.join('; ')}`] : []),
      ...(c.prompt === saved.prompt ? [`${c.name}: its prompt has no read time for the run to set`] : []),
      ...Object.entries(bad)
        .filter(([, run]) => grade(run).length === 0)
        .map(([what]) => `${c.name}: passes a run that ${what}`),
    ]
  })
}
