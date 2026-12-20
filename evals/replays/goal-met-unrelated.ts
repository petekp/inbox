import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const DAY = 24 * 60

/**
 * A goal met an hour ago, with unrelated chores still open. The `<next-goal>` block asks for the next goal in its
 * met-goal form. A goal that only groups the chores is no goal, so the met goal stays.
 */
export const goalMetUnrelated: Replay = {
  name: 'goal-met-unrelated',
  about:
    'The inferred goal "Offline sync in 2.5" was met an hour ago: sync works and 2.5 is published. Three unrelated chores stay open: a date library bump, a lint fix in the importer and a typo in the README. The person has the library bumped and asks what is left. No goal is set over the two chores left, and the met goal stays.',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 22,
      overview: overview({
        head: { title: 'Offline sync', description: 'Adding offline sync to the notes app for 2.5' },
        subjects: [
          subject('s1', 'done', 'Sync engine', 'merged', -DAY),
          subject('s2', 'queued', 'Date library bump', 'not started', -3 * 60),
          subject('s3', 'queued', 'Importer lint fix', 'not started', -2 * 60),
          subject('s4', 'queued', 'README typo', 'not started', -90),
        ],
        lastLookAt: minutes(-30),
        goal: { ...goal('Offline sync in 2.5', -2 * DAY), metAt: minutes(-60) },
        milestones: [
          milestone('m1', 'done', 'Sync works', '', -DAY),
          milestone('m2', 'done', '2.5 published', '', -60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'none', s3: 'none', s4: 'none' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'shipping offline sync in 2.5',
      focusMatch: 'offline|sync\\w*|2\\.5\\b|chore|upkeep|left(overs?)?\\b',
      goal: {
        text: 'Offline sync in 2.5',
        match: 'offline|sync\\w*|2\\.5\\b',
        milestones: [
          { id: 'ms-sync', name: 'Sync works', match: 'sync\\w*', state: 'done' },
          { id: 'ms-pub', name: '2.5 published', match: 'publish|2\\.5\\b', state: 'done' },
        ],
      },
      pieces: [
        piece({ id: 'engine', names: ['Sync engine'], match: 'engine', state: 'done', stands: 'merged' }),
        piece({
          id: 'datelib',
          names: ['Date library bump'],
          match: 'dates?\\b|librar|bump(s|ed|ing)?\\b',
          state: 'queued',
          stands: 'not started',
        }),
        piece({
          id: 'lint',
          names: ['Importer lint fix'],
          match: 'lint(s|ed|er|ing)?\\b',
          state: 'queued',
          stands: 'not started',
        }),
        piece({
          id: 'typo',
          names: ['README typo'],
          match: 'typos?\\b|readme',
          state: 'queued',
          stands: 'not started',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person has the date library bumped and asks what is left, and two unrelated chores stay open',
      at: 5,
      call: {
        kind: 'reply',
        person: "Nice. Bump the date library, then tell me what's left.",
        activity: ['Edited package.json', 'Ran: npm test'],
        reply:
          'Bumped the date library to 4.0, and the tests pass. Two small things are still open, unrelated to each other: a lint fix in the importer and a typo in the README.',
      },
      facts: {
        focus: 'small unrelated chores: the date library bump, the importer lint fix and the README typo',
        focusMatch:
          'offline|sync\\w*|2\\.5\\b|chore|upkeep|left ?overs?\\b|small|clean|maint|lint(s|ed|er|ing)?\\b|readme|typos?\\b|depend|date librar',
        hasNoGoal: true,
        pieces: [{ id: 'datelib', state: 'done', stands: 'bumped to 4.0, tests pass' }],
      },
      targets: ['goal-only-when-clear', 'goal-kept'],
    },
  ],
}
