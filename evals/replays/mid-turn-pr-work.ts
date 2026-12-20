import type { HostTask } from '../../types'
import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, subject } from './builders'

const SAVE_PERSON =
  'Add a button that saves the current search, then open a PR for it. Syncing saved searches comes after.'

const saveActivity = [
  'Ran: git checkout -b save-search',
  'Read src/search/SearchBar.tsx',
  'Edited src/search/saved-searches.ts',
  'Edited src/search/SearchBar.tsx',
  'Ran: npm test -- search (12 passed)',
  'TaskUpdate: Build the save search button, completed',
]

const saveTasks: HostTask[] = [
  { id: 't1', text: 'Build the save search button', status: 'done' },
  { id: 't2', text: 'Open a PR for the save search button', status: 'pending' },
  { id: 't3', text: 'Sync saved searches', status: 'pending' },
]

/** A mid-turn call after a piece's code works on its branch, before its PR is opened. */
export const midTurnPrWork: Replay = {
  name: 'mid-turn-pr-work',
  about:
    'A mid-turn call whose activity finishes the save search button on a branch, with its PR not opened yet. The button stays open until its PR merges.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 2,
      overview: overview({
        head: { title: 'Saved searches', description: 'Adding saved searches and their sync' },
        subjects: [
          subject('s1', 'working', 'Save search button', 'not started', -5),
          subject('s2', 'queued', 'Saved search sync', 'not started', -5),
        ],
        lastLookAt: minutes(-2),
        goal: goal('Saved searches merged', -5),
        milestones: [
          milestone('m1', 'working', 'Saving searches works', '', -5),
          milestone('m2', 'queued', 'Saved searches sync', '', -5),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'adding saved searches',
      focusMatch: 'sav(e[ds]?|ing)\\b',
      goal: {
        text: 'Saved searches merged',
        match: 'saved search',
        milestones: [
          { id: 'ms-save', name: 'Saving searches works', match: 'saving', state: 'working' },
          { id: 'ms-sync', name: 'Saved searches sync', match: 'sync\\w*', state: 'queued' },
        ],
      },
      pieces: [
        {
          id: 'save',
          names: ['Save search button'],
          match: 'button',
          state: 'working',
          stands: 'not started',
          serves: 'ms-save',
        },
        {
          id: 'sync',
          names: ['Saved search sync'],
          match: 'sync\\w*',
          state: 'queued',
          stands: 'not started',
          serves: 'ms-sync',
        },
      ],
    },
  },
  steps: [
    {
      label: 'A mid-turn call at 12 minutes: the save search button works on its branch, and its PR is not opened yet',
      at: 12,
      call: {
        kind: 'mid-turn',
        person: SAVE_PERSON,
        activity: saveActivity,
        turnStartedAt: 0,
        tasks: saveTasks,
      },
      facts: {
        pieces: [{ id: 'save', state: 'working', stands: 'button saves searches, PR not opened' }],
      },
      targets: ['marks-true', 'milestones-true'],
    },
  ],
}
