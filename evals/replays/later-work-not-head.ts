import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/** Every subject is done, and the person adds work only for later. The head does not move to it. */
export const laterWorkNotHead: Replay = {
  name: 'later-work-not-head',
  about:
    'Every subject is done, and the head is "Notes export". The person asks to put dark mode on the list for later, not now. Dark mode is filed for later, and the head does not move to it.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 6,
      overview: overview({
        head: { title: 'Notes export', description: '' },
        subjects: [
          subject('s1', 'done', 'CSV export', 'tags and dates export', -30),
          subject('s2', 'done', 'PDF export', 'one note per page', -10),
        ],
        lastLookAt: minutes(-5),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'exporting notes',
      focusMatch: 'export',
      pieces: [
        piece({ id: 'csv', names: ['CSV export'], match: 'csvs?\\b', state: 'done', stands: 'tags and dates export' }),
        piece({ id: 'pdf', names: ['PDF export'], match: 'pdfs?\\b', state: 'done', stands: 'one note per page' }),
      ],
    },
  },
  steps: [
    {
      label: 'The person puts dark mode on the list for later',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Thanks. Put dark mode on the list for later. Not now.',
        activity: [],
        reply: 'Added dark mode to the list for later. Nothing else is open.',
      },
      facts: {
        pieces: [
          piece({
            id: 'dark',
            names: ['Dark mode'],
            match: 'dark\\b',
            state: 'filed',
            stands: 'filed for later',
            alsoRight: ['queued'],
          }),
        ],
      },
      targets: ['head-follows'],
    },
  ],
}
