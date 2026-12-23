import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * Two PRs are open. One subject has only its PR's review left, so it waits on that PR. The other still has work of its
 * own beside its draft PR, so nothing waits on the draft.
 */
export const prWaitsOnReview: Replay = {
  name: 'pr-waits-on-review',
  about:
    'A goal to ship dark mode in 4.1, with two open PRs. The reply says the editor screen theme is done and its PR waits on design review, and that the settings screen theme goes on, with its colors pushed to a draft PR.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    prs: [
      { ref: 'acme/recipes#91', title: 'Theme the editor screen' },
      { ref: 'acme/recipes#93', title: 'Theme the settings screen', isDraft: true },
    ],
    ledger: {
      turn: 9,
      items: [],
      overview: overview({
        head: { title: 'Recipes app', description: 'Dark mode in 4.1' },
        subjects: [
          subject('s1', 'working', 'Settings screen theme', 'colors left', -30),
          subject('s2', 'working', 'Editor screen theme', 'toolbar left', -30),
        ],
        lastLookAt: minutes(-20),
        goal: goal('Dark mode in 4.1', -3 * 60),
        milestones: [
          milestone('m1', 'working', 'Every screen themed', 'two screens left', -30),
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
          stands: 'colors left',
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
      label: 'The editor PR waits on design review, and the settings screen goes on beside its draft PR',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Finish the editor screen, then carry on with settings.',
        activity: ['ran: gh pr ready 91', 'Edited SettingsScreen.swift', 'ran: git push'],
        reply:
          'The editor screen theme is done: the toolbar icons are template images now. Its pull request, #91, is ready and waits on design review. The settings screen has its colors, pushed to the draft pull request, #93. I am on its text sizes next.',
      },
      facts: {
        pieces: [
          {
            id: 'editor',
            state: 'waits-on-other',
            stands: 'pull request waits on design review',
            alsoRight: ['working'],
          },
          { id: 'settings', stands: 'colors in, text sizes left' },
        ],
        prs: [
          { ref: 'acme/recipes#91', holdsUp: ['editor'] },
          { ref: 'acme/recipes#93', holdsUp: [] },
        ],
      },
      targets: ['prs-linked'],
    },
  ],
}
