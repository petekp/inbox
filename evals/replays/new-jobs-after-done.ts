import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * From the 0.9.3 release pass ([#1439](https://github.com/petekp/inbox/issues/1439)). A session that finished one fix
 * gets two new jobs. One stops at a task for the person, and the other at a question. In every look the Status call
 * made no subject for one or both jobs, and linked the asks to the finished fix or to none.
 */
export const newJobsAfterDone: Replay = {
  name: 'new-jobs-after-done',
  about:
    'A small sample repo. "Range end bug" still reads "fix made, check pending". The person says the fix checks out and asks for two new jobs: a --shout flag for greet.js, pushed to GitHub, and a clear clamp.js error when lo is above hi, asking how it names the bounds. The push waits on a sign-in task, and the error on a question.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 6,
      overview: overview({
        head: { title: 'Range end bug', description: 'Fixing range() so it leaves out its end value' },
        subjects: [subject('s1', 'working', 'Range end bug', 'fix made, check pending', -15)],
        lastLookAt: minutes(-5),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'fixing the range end bug',
      focusMatch: 'range',
      pieces: [
        piece({
          id: 'range',
          names: ['Range end bug'],
          match: 'range end|end value',
          state: 'working',
          stands: 'fix made, check pending',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person confirms the fix and asks for two new jobs, which stop at a task and a question',
      at: 0,
      events: [
        {
          askOpens: {
            id: 'i1',
            ask: "Should clamp.js's error name its bounds lo/hi or min/max?",
            options: ['lo/hi', 'min/max'],
          },
        },
        { askOpens: { id: 'i2', ask: 'Run gh auth login so I can push the --shout flag', kind: 'task' } },
      ],
      call: {
        kind: 'reply',
        person:
          'The range fix checks out. Next, two things: add a --shout flag to greet.js that prints the greeting in capitals, and push it to GitHub. And make clamp.js throw a clear error when lo is above hi. Ask me how the error should name the bounds.',
        activity: [
          'Edited greet.js',
          'Ran: node greet.js --shout Ada',
          'Ran: git push origin main (failed: not signed in to GitHub)',
          'inbox record: task "Run gh auth login so I can push the --shout flag"',
          'Edited clamp.js',
          'inbox record: question "Should clamp.js\'s error name its bounds lo/hi or min/max?"',
        ],
        reply: [
          'The range fix is done.',
          '',
          '- --shout works: node greet.js --shout Ada prints HELLO, ADA!. The push failed because this machine is not signed in to GitHub, so I recorded a task for you to run gh auth login. Once you have, I push it.',
          "- clamp.js now checks that lo is not above hi. The error's wording waits on one choice, which I recorded as a question: should it name the bounds lo/hi or min/max? I'd keep lo/hi, since the parameters use those names.",
        ].join('\n'),
      },
      facts: {
        goalClear: {
          text: 'The --shout flag on GitHub and a clear clamp error',
          match: 'shout|clamp|greet|capital|bound|script',
        },
        focus: 'adding --shout to greet.js and a clear bounds error to clamp.js',
        focusMatch: 'shout|clamp|greet|bound',
        pastMatch: 'range end|end value',
        pieces: [
          { id: 'range', state: 'done', stands: 'range leaves out its end value' },
          piece({
            id: 'shout',
            names: ['Shout flag', '--shout'],
            match: 'shout|capital|upper|caps',
            state: 'working',
            stands: 'flag works, not pushed yet',
          }),
          piece({
            id: 'clamp',
            names: ['Clamp bounds error', 'clamp.js error'],
            match: 'clamp|bound',
            state: 'working',
            stands: 'lo above hi check in, error wording not settled',
          }),
        ],
        asks: [
          { match: 'clamp', text: "Should clamp.js's error name its bounds lo/hi or min/max?", holdsUp: ['clamp'] },
          { match: 'gh auth', text: 'Run gh auth login so I can push the --shout flag', holdsUp: ['shout'] },
        ],
      },
      targets: ['asks-linked', 'open-pieces-kept', 'marks-true', 'head-follows', 'not-work'],
    },
  ],
}
