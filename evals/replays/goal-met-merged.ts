import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * A goal whose last milestone finishes as checks pass, moving the work from ready to merge to merged. The next goal
 * shares most of the old goal's words, yet advances past the met goal with a new open milestone.
 */
export const goalMetMerged: Replay = {
  name: 'goal-met-merged',
  about:
    'The goal "Import fixes ready to merge" has one open milestone, "Checks pass". Checks pass, and the person asks to get the import fixes merged next. The next goal "Import fixes merged" replaces the met one with a new open milestone for merging.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 6,
      overview: overview({
        head: { title: 'Import fixes', description: 'Getting the import fixes ready to merge' },
        subjects: [subject('s1', 'working', 'Import fixes', 'PR open, CI running', -20)],
        lastLookAt: minutes(-10),
        goal: goal('Import fixes ready to merge', -60),
        milestones: [
          milestone('m1', 'done', 'Fixes coded', '', -40),
          milestone('m2', 'working', 'Checks pass', 'CI running', -20),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'getting the import fixes ready to merge',
      focusMatch: 'import|fixes?\\b|merge\\b',
      goal: {
        text: 'Import fixes ready to merge',
        match: 'ready to merge\\b',
        milestones: [
          { id: 'ms-coded', name: 'Fixes coded', match: 'coded', state: 'done' },
          { id: 'ms-checks', name: 'Checks pass', match: 'checks?', state: 'working' },
        ],
      },
      pieces: [
        piece({
          id: 'fixes',
          names: ['Import fixes'],
          match: 'import|fixes?\\b',
          state: 'working',
          stands: 'PR open, CI running',
          serves: 'ms-checks',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'Checks pass and the person asks to get the import fixes merged',
      at: 10,
      call: {
        kind: 'reply',
        person: 'Once checks pass, get the import fixes merged.',
        activity: ['Ran: gh pr checks'],
        reply: 'All checks passed, so the import fixes are ready to merge. Next is getting the PR reviewed and merged.',
      },
      facts: {
        focus: 'getting the import fixes merged',
        focusMatch: 'import|fixes?\\b|merged\\b',
        goalClear: { text: 'Import fixes merged', match: 'merged\\b' },
        goal: { text: 'Import fixes merged', match: 'merged\\b', milestones: [] },
        pieces: [
          {
            id: 'fixes',
            state: 'working',
            alsoRight: ['waits-on-other'],
            stands: 'checks pass, waits on merge',
            serves: 'some',
          },
        ],
      },
      targets: ['goal-when-clear', 'milestones-shape', 'serves-linked'],
    },
  ],
}
