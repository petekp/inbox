/** What the judge checks on a page, each tied to a property of a good Status in `docs/plans/status.md`. */
export const JUDGE_CHECKS = [
  {
    id: 'head',
    property: 1,
    text: 'The head names what the session is focused on now, not a small part of its work or work it has moved past. While a goal is set, the head is the "Now:" line.',
  },
  { id: 'rows-are-work', property: 3, text: "Each row is a piece of the session's work." },
  {
    id: 'each-once',
    property: 4,
    text: 'No two rows are the same work by meaning, and no new row is finished work under a new name.',
  },
  {
    id: 'marks',
    property: 5,
    text: 'Each mark on a row of work fits its piece\'s real state, and every open piece has a row or a place in the "N more" fold.',
  },
  {
    id: 'where-it-stands',
    property: 6,
    text: 'Where it stands says the state of the work, not what the agent is doing, in any words, and keeps parts whose states differ.',
  },
  {
    id: 'child-labels',
    property: 7,
    text: 'Each row of running work sits under the piece it serves, and says in plain words what the work does.',
  },
  {
    id: 'no-restating',
    property: 9,
    text: "No text repeats an open ask or a finding in any words, or says that its piece waits on the person's decision.",
  },
  { id: 'was-lines', property: 12, text: 'A Prev line names the plan that was replaced, or the piece that merged in.' },
  {
    id: 'goal',
    property: 14,
    text: 'The goal names the outcome the facts give, in any words, or one the open work leads to when they give none. It has a finish line, and its Prev line names the goal it replaced.',
  },
  {
    id: 'milestones',
    property: 15,
    text: 'Each milestone is an outcome the goal needs, not a task, and its mark fits the work it stands for. Together they cover every outcome the goal needs.',
  },
  {
    id: 'split',
    property: 16,
    text: 'An open subject under a milestone serves the goal, and one after the goal block serves nothing an open milestone needs.',
  },
] as const

export type JudgeCheckId = (typeof JUDGE_CHECKS)[number]['id']

/** What the judge reads at one checkpoint. */
export type JudgeInput = {
  /** The drawn page as plain text. */
  page: string
  /** The page at the last checkpoint, or null at the first. */
  previous: string | null
  /** The facts up to this point, as `factsText` writes them. */
  facts: string
  /** The checks with something to judge on the page, from `checksToAsk`. The judge is asked no others. */
  asked: JudgeCheckId[]
}

/** What a replay step saves so its page can be judged later, without running the session again. The page is the step's own. */
export type SavedJudgeInput = Omit<JudgeInput, 'page'> & { sha256: string }

/** The text `SavedJudgeInput`'s hash covers, so a page edited by hand is not judged as the one the run drew. */
export const judgeInputText = ({ page, previous, facts, asked }: JudgeInput): string =>
  JSON.stringify([page, previous, facts, asked])

/** The prompt the judge reads. Its system text comes from `judgeSystemText`. */
export function judgePrompt(input: JudgeInput): string {
  return [
    '<page>',
    input.page,
    '</page>',
    '<previous>',
    input.previous ?? '(none)',
    '</previous>',
    '<facts>',
    input.facts,
    '</facts>',
    '<checks>',
    ...JUDGE_CHECKS.filter(c => input.asked.includes(c.id)).map(c => `${c.id}: ${c.text}`),
    '</checks>',
  ].join('\n')
}
