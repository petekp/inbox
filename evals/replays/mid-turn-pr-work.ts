import type { HostTask } from '../../types'
import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, subject } from './builders'

const EXPORT_PERSON = 'Add a CSV export to the reports page, then open a PR for it. PDF export comes after.'

const exportActivity = [
  'Ran: git checkout -b csv-export',
  'Read src/reports/ReportsPage.tsx',
  'Edited src/reports/export-csv.ts',
  'Edited src/reports/ReportsPage.tsx',
  'Ran: npm test -- reports (18 passed)',
  'TaskUpdate: Build the CSV export, completed',
]

const exportTasks: HostTask[] = [
  { id: 't1', text: 'Build the CSV export', status: 'done' },
  { id: 't2', text: 'Open a PR for the CSV export', status: 'pending' },
  { id: 't3', text: 'Add the PDF export', status: 'pending' },
]

/** A mid-turn call after a piece's code works on its branch, before its PR is opened. */
export const midTurnPrWork: Replay = {
  name: 'mid-turn-pr-work',
  about:
    'A mid-turn call whose activity finishes the CSV export on a branch, with its PR not opened yet. The export stays open until its PR merges.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 2,
      overview: overview({
        head: { title: 'Report exports', description: 'Adding CSV and PDF export to reports' },
        subjects: [
          subject('s1', 'working', 'CSV export', 'not started', -5),
          subject('s2', 'queued', 'PDF export', 'not started', -5),
        ],
        lastLookAt: minutes(-2),
        goal: goal('Report exports merged', -5),
        milestones: [
          milestone('m1', 'working', 'CSV export merged', '', -5),
          milestone('m2', 'queued', 'PDF export merged', '', -5),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'adding CSV and PDF export to reports',
      focusMatch: 'export',
      goal: {
        text: 'Report exports merged',
        match: 'export',
        milestones: [
          { id: 'ms-csv', name: 'CSV export merged', match: 'csv', state: 'working' },
          { id: 'ms-pdf', name: 'PDF export merged', match: 'pdf', state: 'queued' },
        ],
      },
      pieces: [
        {
          id: 'csv',
          names: ['CSV export'],
          match: 'csv',
          state: 'working',
          stands: 'not started',
          serves: 'ms-csv',
        },
        {
          id: 'pdf',
          names: ['PDF export'],
          match: 'pdf',
          state: 'queued',
          stands: 'not started',
          serves: 'ms-pdf',
        },
      ],
    },
  },
  steps: [
    {
      label: 'A mid-turn call at 12 minutes: the CSV export works on its branch, and its PR is not opened yet',
      at: 12,
      call: {
        kind: 'mid-turn',
        person: EXPORT_PERSON,
        activity: exportActivity,
        turnStartedAt: 0,
        tasks: exportTasks,
      },
      facts: {
        pieces: [{ id: 'csv', state: 'working', stands: 'export works, PR not opened' }],
      },
      targets: ['marks-true', 'milestones-true'],
    },
  ],
}
