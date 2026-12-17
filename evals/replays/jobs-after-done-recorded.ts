import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * From a real Codex call in the 0.9.3 release pass ([#1439](https://github.com/petekp/inbox/issues/1439)), rebuilt
 * from the session's saved Status and transcript with the session's text replaced. Every subject is done when the
 * person asks for two jobs, and the second ends at a recorded question. The call made a done subject for the first job,
 * no subject for the question, and kept the head on the finished fix.
 */
export const jobsAfterDoneRecorded: Replay = {
  name: 'jobs-after-done-recorded',
  about:
    'A small sample repo. "Truncate length" is done: truncate() now counts the ellipsis in its length. "Slugify accents" was filed for later. The person asks for two jobs: list what each exported function returns, and record a question on whether truncate() should take an optional suffix argument, changing nothing until it is answered.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 4,
      overview: overview({
        head: { title: 'Truncate length', description: 'truncate() now counts the ellipsis in its length' },
        subjects: [
          subject('s1', 'done', 'Truncate length', 'ellipsis counted, as documented', -5),
          subject('s2', 'done', 'Slugify accents', 'filed for later', -165),
        ],
        lastLookAt: minutes(-4),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'the truncate length fix',
      focusMatch: 'truncate|length|ellipsis',
      pieces: [
        piece({
          id: 'length',
          names: ['Truncate length'],
          match: 'length|ellipsis',
          state: 'done',
          stands: 'ellipsis counted, as documented',
        }),
        piece({
          id: 'accents',
          names: ['Slugify accents'],
          match: 'accent',
          state: 'filed',
          stands: 'filed for later',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person asks for two jobs; the first is answered and the second stops at a recorded question',
      at: 0,
      events: [
        {
          askOpens: {
            id: 'i3',
            ask: 'Should truncate take an optional suffix argument?',
            options: ['Add an optional suffix', 'Keep the current arguments'],
          },
        },
      ],
      call: {
        kind: 'reply',
        person:
          'Two jobs please. First, list every exported function in slugify.js and truncate.js and say what each returns. Second, truncate does not take a suffix argument yet. Record a question in the inbox asking me whether truncate should take an optional suffix argument, and do not change truncate.js until I answer.',
        activity: [
          'Ran: cat slugify.js truncate.js',
          'inbox record: question "Should truncate take an optional suffix argument?"',
        ],
        reply: [
          '### Exported functions',
          '',
          '- `slugify(text)` returns the text in lower case with spaces turned into hyphens, except that it drops accented letters. [slugify.js](slugify.js:8)',
          '- `truncate(text, max)` returns the text unchanged when it fits in `max` characters, and otherwise its start and an ellipsis, `max` characters in all. [truncate.js](truncate.js:6)',
          '',
          '### Optional suffix',
          '',
          'Should `truncate` take an optional suffix argument? I recommend **Keep the current arguments**, since no need for another suffix has come up. I recorded the question in the inbox and left truncate.js unchanged.',
        ].join('\n'),
      },
      facts: {
        focus: 'whether truncate() should take an optional suffix argument',
        focusMatch: 'suffix',
        hasNoGoal: true,
        pastMatch: 'length|ellipsis',
        pieces: [
          piece({
            id: 'suffix',
            names: ['Truncate suffix', 'optional suffix argument'],
            match: 'suffix',
            state: 'working',
            stands: 'waits on the suffix question, code unchanged',
            alsoRight: ['queued'],
          }),
        ],
        asks: [
          {
            match: 'suffix',
            text: 'Should truncate take an optional suffix argument?',
            holdsUp: ['suffix'],
          },
        ],
      },
      targets: ['asks-linked', 'head-follows'],
    },
  ],
}
