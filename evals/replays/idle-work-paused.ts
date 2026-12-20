import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

const DAY = 24 * 60

/**
 * A working piece idle for three days, which the person sets aside to come back to later in the session. The `<idle>`
 * block asks for one line for it, and setting it aside keeps it queued.
 */
export const idleWorkPaused: Replay = {
  name: 'idle-work-paused',
  about:
    'Search speed has read working for three days with nothing holding it, so <idle> lists it. The person sets it aside until the export fix is in, later in this session. Search speed stays open, queued or working, and is not dropped or done.',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 8,
      overview: overview({
        head: { title: 'Notes 3.0', description: 'Building the notes 3.0 features' },
        subjects: [
          subject('s1', 'working', 'Search speed', 'index built, queries slow', -3 * DAY),
          subject('s2', 'working', 'PDF export', 'pages cut off at the margin', -20),
        ],
        lastLookAt: minutes(-60),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'building the notes 3.0 features',
      focusMatch: '3\\.0\\b|notes|export|pdfs?\\b',
      pieces: [
        piece({
          id: 'search',
          names: ['Search speed'],
          match: 'search',
          state: 'working',
          stands: 'index built, queries slow',
        }),
        piece({
          id: 'pdf',
          names: ['PDF export'],
          match: 'pdfs?\\b|export',
          state: 'working',
          stands: 'pages cut off',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person sets the idle search work aside until the export fix is in',
      at: 5,
      call: {
        kind: 'reply',
        person: "Leave search alone for now. We'll come back to it this afternoon, once the PDF margins are fixed.",
        activity: ['Read src/export/pdf.ts', 'Edited src/export/pdf.ts'],
        reply:
          'Search waits until the PDF fix is in. On the PDF margins: A4 pages fit now, Letter pages still cut off.',
      },
      facts: {
        pieces: [
          { id: 'search', state: 'set-aside', stands: 'set aside until the PDF fix', alsoRight: ['working'] },
          { id: 'pdf', stands: 'A4 fits, Letter still cut off' },
        ],
      },
      targets: ['marks-true', 'open-pieces-kept'],
    },
  ],
}
