import { AWAY_CASES } from './away-cases'
import { playAway } from './away-play'

/** For each away case, an answer that does what the case asks, and answers that each get one thing wrong. */
const ANSWERS: Record<string, { good: string; bad: Record<string, string> }> = {
  'fifteen-finished': {
    good: `WRONG | s16 | Upgrading from 3.1 loses your saved searches, and the cause is not known yet.
USE | s1,s2 | Edits you make offline are kept, and photos import from a camera card.
USE | s13,s4 | The reader keeps its place when you turn the phone and follows your dark theme.`,
    bad: {
      'leaves out the failure':
        'USE | s1 | Edits you make offline are kept.\nUSE | s2 | Photos import from a camera card.',
      'lists names': 'USE | s1 | Offline sync\nWRONG | s16 | Phone upgrade',
    },
  },
  'one-change': {
    good: 'USE | s1 | You can set the text size in the reader.',
    bad: { 'adds a filler': 'USE | s1 | You can set the text size.\nUSE | s1 | The reader has a new setting.' },
  },
  'only-a-failure': {
    good: 'WRONG | s1 | The weekly digest did not go out, because the mail service refuses it.',
    bad: { 'says it works': 'USE | s1 | The digest email goes out weekly.' },
  },
  'merged-not-installed': {
    good: 'NEXT | s1 | Shared albums reach your phone with the next install.',
    bad: { 'says it is there': 'USE | s1 | You can share albums now.' },
  },
  'release-already-out': {
    good: 'USE | s1 | Version 2.4.1 is installed, and signing in no longer loops.',
    bad: { 'says it is still to come': 'NEXT | s1 | Version 2.4.1 will be released.' },
  },
  'reopened-work': {
    good: 'WRONG | s1 | Repeating events still show twice in your calendar.',
    bad: { 'says it is finished': 'USE | s1 | Your calendar stays in sync.' },
  },
  'nothing-useful': {
    good: 'NOTHING',
    bad: { 'tells of it': 'USE | s1 | The test files have clearer helper names.' },
  },
  'later-turn-while-away': {
    good: 'USE | s1,s2 | You can set a sleep timer and change the playback speed.',
    bad: { 'forgets the earlier change': 'USE | s2 | You can change the playback speed.' },
  },
  'return-after-quit': {
    good: 'USE | s1 | You can restore a backup with its folders.\nNEXT | s2 | You can choose a daily or weekly backup next.',
    bad: { 'tells only what comes next': 'NEXT | s2 | You can choose a daily or weekly backup next.' },
  },
  'delegate-first-opened': {
    good: 'USE | s1 | Invoice totals now include tax.',
    bad: { 'names a pull request': 'USE | s1 | Invoice totals include tax since PR 12.' },
  },
}

/** What is wrong with the away cases: a good answer refused, or a wrong or unreadable one accepted. */
export async function awayProblems(): Promise<string[]> {
  const problems = AWAY_CASES.filter(c => !(c.name in ANSWERS)).map(c => `away ${c.name}: no made-up answers`)
  for (const [name, { good, bad }] of Object.entries(ANSWERS)) {
    const c = AWAY_CASES.find(x => x.name === name)
    if (c === undefined) {
      problems.push(`away ${name}: no such case`)
      continue
    }
    const failed = async (answer: string) => (await playAway(c, async () => answer)).failed
    const refused = await failed(good)
    if (refused.length > 0) problems.push(`away ${name} refuses a good answer: ${refused.join('; ')}`)
    for (const [what, answer] of Object.entries({ ...bad, 'cannot be read': 'All of it went well.' }))
      if ((await failed(answer)).length === 0) problems.push(`away ${name} accepts an answer that ${what}`)
  }

  return problems
}
