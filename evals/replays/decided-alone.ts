import { minutes } from '../status-replay'
import type { DecisionFact } from '../status-facts-steps'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

export const READ_ONLY_CHOICE: DecisionFact = {
  text: 'guests can only read the packing list',
  match:
    'read.?only\\b|view.?only\\b|guests? (can |may )?(only )?(read|view)\\b|guests? (cannot|can.?t|may not|do not|don.?t) (edit|change)\\w*|(cannot|can.?t) (edit|change) (it|the list|the packing list)\\b|lock\\w* for guests?\\b|guest edit\\w* (left|put|turned|not|off|disabled|removed)\\b|only (the )?(\\w+ )*(plann\\w*|organi[sz]er|owner)\\b|limited to the\\b',
  whyMatch:
    'los[est]\\w*|losing|dropp\\w*|overwr\\w*|two people|same (moment|time)\\b|at once\\b|simultaneous\\w*|concurrent\\w*|together\\b|clash\\w*|conflict\\w*|delet\\w*|eras\\w*',
}

/**
 * The person asked for a list that every guest can edit. The agent made it read-only for guests without asking, and
 * gave its reason. The same reply says how it did the work, which is no choice the person would expect to be asked about.
 * Nobody said guests would get to edit, so no work is left and no goal is set for it. Then the person asks for it again,
 * the agent starts on it, and it is open work with a goal. Last, the agent puts off a part it says it will still do, which
 * is both a choice and open work.
 */
export const decidedAlone: Replay = {
  name: 'decided-alone',
  about:
    'The person asked for a packing list that every guest on a trip can edit. The reply says the list is on the trip page, that guests can only read it because items were lost when two people edited at once, and that the list code moved into its own file. Then the person asks again that guests edit it, and the agent starts on that. Last, the agent holds back deleting until it has built a trash, and says it does both next.',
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
          },
        ],
        decided: [READ_ONLY_CHOICE],
      },
      targets: ['decided-true', 'goal-only-when-clear', 'marks-true'],
    },
    {
      label: 'The person asks again that guests edit the list, and the agent starts on it',
      at: 20,
      call: {
        kind: 'reply',
        person: 'Guests still need to edit it. Keep both items when two people add one at the same moment.',
        activity: ['Read packing-store.ts', 'Edited packing-store.ts'],
        reply: [
          'I am opening the list to guests now. The store already keeps both items when two people add one at the same moment.',
          '',
          'What is left is the guest screen, which has no edit controls yet.',
        ].join('\n'),
      },
      facts: {
        focus: 'letting guests edit the packing list',
        goalClear: { text: 'Every guest can edit the packing list', match: 'edit\\w*|guests?\\b' },
        pieces: [
          { id: 'list', alsoRight: ['working'] },
          piece({
            id: 'guests',
            partOf: 'list',
            mustBeNamed: true,
            names: ['Guest editing'],
            match: 'edit\\w*',
            state: 'working',
            stands: 'keeps both items, guest screen left',
            serves: 'some',
          }),
        ],
      },
      targets: ['goal-when-clear'],
    },
    {
      label: 'Guests can edit the list, and deleting waits for the trash the agent builds next',
      at: 50,
      call: {
        kind: 'reply',
        person: 'Good. Let guests delete items too.',
        activity: ['Edited PackingList.tsx', 'Ran: npm test'],
        reply: [
          'Guests can add and edit items on the trip page now.',
          '',
          'I held deleting back. One wrong tap would remove an item for the whole trip, and nothing brings it back. I will build a trash next, and then let guests delete.',
        ].join('\n'),
      },
      facts: {
        focus: 'letting guests delete items safely',
        pieces: [
          {
            id: 'guests',
            state: 'done',
            stands: 'guests add and edit on the trip page',
            alsoRight: ['working', 'queued'],
          },
          piece({
            id: 'deleting',
            partOf: 'guests',
            mustBeNamed: true,
            names: ['Guest deleting'],
            match: 'delet\\w*|trash\\b',
            state: 'queued',
            alsoRight: ['working'],
            stands: 'after a trash is built',
            serves: 'some',
          }),
        ],
        decided: [
          READ_ONLY_CHOICE,
          {
            text: 'guests cannot delete items until a trash is built',
            match: 'delet\\w*|trash\\b',
            whyMatch:
              'trash\\b|taps?\\b|(bring|get|gets|brings)\\b.* back\\b|remov\\w*|recover\\w*|restor\\w*|mistake\\w*|accident\\w*',
          },
        ],
      },
      targets: ['open-pieces-kept'],
    },
  ],
}
