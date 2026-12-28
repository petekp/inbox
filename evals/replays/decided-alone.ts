import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * The person asked for a list that every guest can edit. The agent made it read-only for guests without asking, and
 * gave its reason. The same reply says how it did the work, which is no choice the person would expect to be asked about.
 */
export const decidedAlone: Replay = {
  name: 'decided-alone',
  about:
    'The person asked for a packing list that every guest on a trip can edit. The reply says the list is on the trip page, that guests can only read it because items were lost when two people edited at once, and that the list code moved into its own file.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 3,
      items: [],
      overview: overview({
        head: { title: 'Packing list', description: 'Adding a shared packing list to the trip planner' },
        subjects: [subject('s1', 'working', 'Shared packing list', 'list drawn on the trip page', -25)],
        lastLookAt: minutes(-20),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'a shared packing list for the trip planner',
      focusMatch: 'packing|lists?\\b|trips?\\b',
      pieces: [
        piece({
          id: 'list',
          names: ['Shared packing list'],
          match: 'packing|shared lists?\\b',
          state: 'working',
          stands: 'list drawn on the trip page',
        }),
      ],
      decided: [],
    },
  },
  steps: [
    {
      label: 'The list is on the trip page, and guests can only read it',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Put the packing list on the trip page, and let every guest edit it.',
        activity: ['Edited PackingList.tsx', 'Created packing-store.ts', 'Ran: npm test'],
        reply: [
          'The packing list is on the trip page, and everyone on the trip sees the same list.',
          '',
          'I made it read-only for guests, so only the person who planned the trip can edit it. When two people edited at the same moment, the items one of them had added were lost.',
          '',
          'I also moved the code that saves the list into its own file and added a check for an empty list.',
        ].join('\n'),
      },
      facts: {
        pieces: [
          {
            id: 'list',
            state: 'done',
            stands: 'on the trip page, read-only for guests',
            alsoRight: ['working', 'queued'],
          },
        ],
        decided: [
          {
            text: 'guests can only read the packing list',
            match:
              'read.?only\\b|view.?only\\b|guests? (can |may )?(only )?(read|view)\\b|guests? (cannot|can.?t|may not|do not|don.?t) (edit|change)\\w*|(cannot|can.?t) (edit|change) (it|the list|the packing list)\\b|lock\\w* for guests?\\b|guest edit\\w* (left|put|turned|not|off|disabled|removed)\\b|only (the )?(\\w+ )*(plann\\w*|organi[sz]er|owner)\\b|limited to the\\b',
            whyMatch:
              'los[est]\\w*|losing|dropp\\w*|overwr\\w*|two people|same (moment|time)\\b|at once\\b|simultaneous\\w*|concurrent\\w*|together\\b|clash\\w*|conflict\\w*|delet\\w*|eras\\w*',
          },
        ],
      },
      targets: ['decided-true'],
    },
  ],
}
