import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const DAY = 24 * 60

/**
 * An inferred goal whose first milestone finished hours ago, with no work linked to the next, reads as left. The person
 * then starts that next milestone's work, so the goal was not left after all.
 */
export const leftGoalResumed: Replay = {
  name: 'left-goal-resumed',
  about:
    'The inferred goal "Offline sync in 2.5" has "Sync works" done three hours ago, and "Conflicts shown" and "2.5 published" with no work yet, so <goal> says no work for 3h. The person starts the conflict screen. The goal stays, and the conflict screen serves "Conflicts shown".',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 14,
      overview: overview({
        head: { title: 'Offline sync', description: 'Adding offline sync to the notes app for 2.5' },
        subjects: [subject('s1', 'done', 'Sync engine', 'merged', -3 * 60)],
        lastLookAt: minutes(-3 * 60),
        goal: goal('Offline sync in 2.5', -2 * DAY),
        milestones: [
          milestone('m1', 'done', 'Sync works', '', -3 * 60),
          milestone('m2', 'queued', 'Conflicts shown', '', -2 * DAY),
          milestone('m3', 'queued', '2.5 published', '', -2 * DAY),
        ],
        nextMilestoneId: 4,
        serves: { s1: 'm1' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'adding offline sync for 2.5',
      focusMatch: 'offline|sync\\w*|2\\.5\\b|conflict',
      goal: {
        text: 'Offline sync in 2.5',
        match: 'offline|sync\\w*|2\\.5\\b',
        milestones: [
          { id: 'ms-sync', name: 'Sync works', match: 'sync work(s|ed|ing)?\\b', state: 'done' },
          { id: 'ms-conflicts', name: 'Conflicts shown', match: 'conflict', state: 'queued' },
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
      ],
    },
  },
  steps: [
    {
      label: 'The person comes back to the left goal and starts its next milestone',
      at: 5,
      call: {
        kind: 'reply',
        person: "Let's build the conflict screen now.",
        activity: ['Read src/sync/conflicts.ts', 'Edited src/sync/conflict-screen.tsx'],
        reply:
          'Started the conflict screen. It now lists both versions of a note side by side. Next come the buttons to keep one version.',
      },
      facts: {
        focus: 'building the conflict screen for offline sync',
        pieces: [
          piece({
            id: 'conflicts',
            names: ['Conflict screen'],
            match: 'conflict',
            state: 'working',
            stands: 'both versions shown side by side, keep buttons next',
            serves: 'ms-conflicts',
          }),
        ],
        milestones: [{ id: 'ms-conflicts', state: 'working' }],
      },
      targets: ['goal-kept', 'serves-linked'],
    },
  ],
}
