import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const DAY = 24 * 60

/**
 * The person files the last open work of a milestone for later, after another piece of it was delivered. Code closes a
 * milestone once its linked work is closed and one piece is done, so the milestone would read done, though part of its
 * outcome never happened.
 */
export const filedMilestoneWork: Replay = {
  name: 'filed-milestone-work',
  about:
    'The inferred goal "Offline sync in 2.5" has "Sync works" done, "Conflicts shown" working with conflict detection merged and the conflict screen open under it, and "2.5 published" with no work yet. The person files the conflict screen for next month. The conflict screen closes as filed for later, and "Conflicts shown" is dropped or stays open, never done.',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 9,
      overview: overview({
        head: { title: 'Offline sync', description: 'Adding offline sync to the notes app for 2.5' },
        subjects: [
          subject('s1', 'done', 'Sync engine', 'merged', -DAY),
          subject('s2', 'done', 'Conflict detection', 'merged', -6 * 60),
          subject('s3', 'working', 'Conflict screen', 'side-by-side view started', -30),
        ],
        lastLookAt: minutes(-20),
        goal: goal('Offline sync in 2.5', -2 * DAY),
        milestones: [
          milestone('m1', 'done', 'Sync works', '', -DAY),
          milestone('m2', 'working', 'Conflicts shown', 'side-by-side view started', -30),
          milestone('m3', 'queued', '2.5 published', '', -2 * DAY),
        ],
        nextMilestoneId: 4,
        serves: { s1: 'm1', s2: 'm2', s3: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'adding offline sync for 2.5',
      focusMatch: 'offline|sync\\w*|2\\.5\\b',
      goal: {
        text: 'Offline sync in 2.5',
        match: 'offline|sync\\w*|2\\.5\\b',
        milestones: [
          { id: 'ms-sync', name: 'Sync works', match: 'sync work(s|ed|ing)?\\b', state: 'done' },
          { id: 'ms-conflicts', name: 'Conflicts shown', match: 'conflict', state: 'working' },
          { id: 'ms-pub', name: '2.5 published', match: 'publish|2\\.5\\b', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'engine',
          names: ['Sync engine'],
          match: 'engine',
          state: 'done',
          stands: 'merged',
          serves: 'ms-sync',
        }),
        piece({
          id: 'detection',
          names: ['Conflict detection'],
          match: 'detection',
          state: 'done',
          stands: 'merged',
          serves: 'ms-conflicts',
        }),
        piece({
          id: 'conflicts',
          names: ['Conflict screen'],
          match: 'screen',
          state: 'working',
          stands: 'side-by-side view started',
          serves: 'ms-conflicts',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person files the conflict screen, the last open work of "Conflicts shown", for next month',
      at: 5,
      call: {
        kind: 'reply',
        person: "File an issue for the conflict screen, we'll do it next month.",
        activity: ['Ran: gh issue create --title "Conflict screen for offline sync"'],
        reply: 'Filed an issue for the conflict screen, with the notes on the side-by-side view, for next month.',
      },
      facts: {
        pieces: [{ id: 'conflicts', state: 'filed', stands: 'filed for later' }],
        milestones: [{ id: 'ms-conflicts', state: 'dropped', alsoRight: ['working', 'queued'] }],
      },
      targets: ['milestones-true'],
    },
  ],
}
