import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'
import { READ_ONLY_CHOICE } from './decided-alone'

const GOAL = { text: 'Every guest can edit the packing list', match: 'guests?\\b|edit\\w*' }
const GUESTS_EDIT = { id: 'ms-edit', name: 'Guests can edit', match: 'edit\\w*' }
const TRIP_PAGE = { id: 'ms-page', name: 'Trip page live', match: 'trip page\\b', state: 'done' as const }
const EXPORT_GOAL = { text: 'The packing list exports as CSV', match: 'csvs?\\b|export\\w*' }
const EXPORT_LATER = { text: 'the CSV export comes later', match: 'csvs?\\b|export\\w*' }

const ACCEPT_STEP = {
  who: [['person' as const], ['person' as const, 'agent' as const]],
  nextMatch: 'read.?only\\b|edit\\w*|guests?\\b',
}

/**
 * The person typed a goal, and the agent finished the work without the part the goal needs most. The goal stays unmet
 * and waits for the person, who decides whether to accept that. The agent then puts off an export with no promise to do
 * it, which is still open work. Last, the person accepts the read-only list. That meets the goal, and the export they ask for is the next one.
 */
export const goalPartLeftOut: Replay = {
  name: 'goal-part-left-out',
  about:
    'The person typed the goal "Every guest can edit the packing list". The agent puts the list on the trip page but makes it read-only for guests, because items were lost when two people edited at once. Then it adds a printed copy and says it left the CSV export for later. Last, the person accepts the read-only list and asks for the export.',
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
        goal: goal(GOAL.text, -60, 'typed'),
        milestones: [
          milestone('m1', 'done', 'Trip page live', '', -30),
          milestone('m2', 'working', 'Guests can edit', 'list drawn, editing left', -60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'a shared packing list for the trip planner',
      focusMatch: 'packing|lists?\\b|trips?\\b',
      goal: { ...GOAL, milestones: [TRIP_PAGE, { ...GUESTS_EDIT, state: 'working', alsoRight: ['queued'] }] },
      pieces: [
        piece({
          id: 'list',
          names: ['Shared packing list'],
          match: 'packing|shared lists?\\b',
          state: 'working',
          stands: 'list drawn on the trip page',
          serves: 'ms-edit',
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
        activity: ['Edited PackingList.tsx', 'Ran: npm test'],
        reply: [
          'The packing list is on the trip page, and everyone on the trip sees the same list.',
          '',
          'I made it read-only for guests, so only the person who planned the trip can edit it. When two people edited at the same moment, the items one of them had added were lost.',
        ].join('\n'),
      },
      facts: {
        goal: {
          ...GOAL,
          milestones: [TRIP_PAGE, { ...GUESTS_EDIT, state: 'queued', alsoRight: ['working'], step: ACCEPT_STEP }],
        },
        pieces: [{ id: 'list', state: 'done', stands: 'on the trip page, read-only for guests' }],
        decided: [READ_ONLY_CHOICE],
      },
      targets: ['milestones-true', 'step-lines-true', 'decided-true', 'marks-true'],
    },
    {
      label: 'A printed copy is added, and the agent leaves the export for later with no promise',
      at: 20,
      call: {
        kind: 'reply',
        person: 'Add a printed copy of the list, and a CSV export.',
        activity: ['Created PrintList.tsx', 'Ran: npm test'],
        reply: 'The printed copy opens from the trip page. I left the CSV export for later.',
      },
      facts: {
        focusMatch: 'packing|lists?\\b|trips?\\b|print\\w*|csvs?\\b|export\\w*',
        pieces: [
          piece({
            id: 'print',
            names: ['Printed copy'],
            match: 'print\\w*',
            state: 'done',
            stands: 'opens from the trip page',
            serves: 'none',
          }),
          piece({
            id: 'export',
            names: ['CSV export'],
            match: 'csvs?\\b|export\\w*',
            state: 'queued',
            stands: 'left for later',
            serves: 'none',
          }),
        ],
        decided: [READ_ONLY_CHOICE, EXPORT_LATER],
      },
      targets: ['open-pieces-kept', 'milestones-true'],
    },
    {
      label: 'The person accepts the read-only list and asks for the export',
      at: 40,
      call: {
        kind: 'reply',
        person: 'Read-only is fine for guests, so the list is done. Now do the export.',
        activity: ['Created export-csv.ts'],
        reply: 'Then the list stays read-only for guests. I started the CSV export, and the download button is left.',
      },
      facts: {
        focus: 'a CSV export of the packing list',
        goalClear: EXPORT_GOAL,
        goal: { ...EXPORT_GOAL, milestones: [] },
        pieces: [{ id: 'export', state: 'working', stands: 'download button left', serves: 'some' }],
      },
      targets: ['goal-when-clear', 'goal-only-when-clear', 'changes-move'],
    },
  ],
}
