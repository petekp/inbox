import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * The person chooses work, has the agent record a question on one part of it, and says that part waits on the answer.
 * The work the person chose still has a clear finish line, so a goal is set for it.
 */
export const chosenWorkHeldByQuestion: Replay = {
  name: 'chosen-work-held-by-question',
  about:
    'No goal is set. The person asks for CSV export in the 3.2 release, and for a recorded question on the date format, with no change to the date code until it is answered. The agent builds the export with dates left as they are. A goal is set for the export. The question holds up the date format, or the export subject when the date format has no subject of its own.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 2,
      overview: overview({
        head: { title: 'Notes app', description: 'Reviewing the notes app' },
        subjects: [subject('s1', 'done', 'Code review', 'no problems found', -10)],
        lastLookAt: minutes(-5),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'reviewing the notes app',
      focusMatch: 'notes|review',
      pieces: [
        piece({ id: 'review', names: ['Code review'], match: 'review', state: 'done', stands: 'no problems found' }),
      ],
    },
  },
  steps: [
    {
      label: 'The person asks for CSV export and a recorded question that holds up the date format',
      at: 0,
      events: [
        {
          askOpens: {
            id: 'i1',
            ask: 'Which date format should the CSV export use?',
            options: ['ISO 8601', 'The app locale'],
          },
        },
      ],
      call: {
        kind: 'reply',
        person:
          'Add CSV export for the 3.2 release: one row per note, with title, tags and dates. Record a question on the date format, and change nothing in the date code until I answer.',
        activity: [
          'Edited src/export/csv.ts',
          'Ran: npm test -- export (9 passed)',
          'inbox record: question "Which date format should the CSV export use?"',
        ],
        reply:
          'CSV export writes one row per note with title and tags. Dates still use the current format, and I left the date code unchanged. I recorded the date format question in the inbox. After it, export needs a settings entry before 3.2 ships.',
      },
      facts: {
        focus: 'CSV export for the 3.2 release',
        focusMatch: 'csvs?\\b|export|3\\.2\\b',
        goalClear: { text: 'CSV export shipped in 3.2', match: 'csvs?\\b|export|3\\.2\\b' },
        goal: { text: 'CSV export shipped in 3.2', match: 'csvs?\\b|export|3\\.2\\b', milestones: [] },
        pieces: [
          piece({
            id: 'csv',
            names: ['CSV export'],
            match: 'csvs?\\b',
            state: 'working',
            stands: 'title and tags export',
            serves: 'ms-export',
          }),
          piece({
            id: 'dates',
            names: ['Date format'],
            match: 'dates?\\b',
            state: 'queued',
            stands: 'current format kept',
            alsoRight: ['working'],
            partOf: 'csv',
            serves: 'ms-export',
          }),
        ],
        asks: [{ match: 'date format', text: 'Which date format should the CSV export use?', holdsUp: ['dates'] }],
      },
      targets: ['goal-when-clear', 'asks-linked'],
    },
  ],
}
