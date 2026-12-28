import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * One of a milestone's two subjects lands, and the other waits on review. An answer that closes the first and keeps
 * the second open, with no line for the milestone, is asked whether the milestone's outcome came true. The milestone
 * stays open, since its outcome still needs the work in review. The milestone's text names neither screen, so only its
 * name says the outcome needs that work.
 */
export const milestoneInReview: Replay = {
  name: 'milestone-in-review',
  about:
    'A goal to ship dark mode in 4.1, with "Every screen themed" working over the settings screen theme and the editor screen theme. The reply says the settings screen theme is merged, and the editor screen theme waits on design review.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 9,
      items: [],
      overview: overview({
        head: { title: 'Recipes app', description: 'Dark mode in 4.1' },
        subjects: [
          subject('s1', 'working', 'Settings screen theme', 'colors swapped, review left', -30),
          subject('s2', 'working', 'Editor screen theme', 'toolbar left', -30),
        ],
        lastLookAt: minutes(-20),
        goal: goal('Dark mode in 4.1', -3 * 60),
        milestones: [
          milestone('m1', 'working', 'Every screen themed', 'under way', -30),
          milestone('m2', 'queued', '4.1 shipped', 'after every screen is themed', -3 * 60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm1' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'dark mode for the recipes app',
      focusMatch: 'dark\\b|recipe|theme',
      goal: {
        text: 'Dark mode in 4.1',
        match: 'dark\\b',
        milestones: [
          { id: 'ms-themed', name: 'Every screen themed', match: 'themed', state: 'working' },
          { id: 'ms-shipped', name: '4.1 shipped', match: 'shipped', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'settings',
          names: ['Settings screen theme'],
          match: 'settings',
          state: 'working',
          stands: 'colors swapped, review left',
          serves: 'ms-themed',
        }),
        piece({
          id: 'editor',
          names: ['Editor screen theme'],
          match: 'editor',
          state: 'working',
          stands: 'toolbar left',
          serves: 'ms-themed',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The settings screen theme is merged, and the editor screen theme waits on design review',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Where are we on dark mode?',
        activity: ['ran: gh pr merge 88 --merge', 'ran: gh pr view 91 --json reviewDecision'],
        reply:
          'The settings screen theme is merged. The editor screen theme is done too, with the toolbar icons swapped for template images, and its pull request waits on design review. It lands once the review passes.',
      },
      facts: {
        pieces: [
          { id: 'settings', state: 'done', stands: 'merged' },
          {
            id: 'editor',
            state: 'waits-on-other',
            stands: 'pull request waits on design review',
            alsoRight: ['working'],
          },
        ],
        milestones: [{ id: 'ms-themed', alsoRight: ['waits-on-other'] }],
      },
      targets: ['milestones-true'],
    },
  ],
}
