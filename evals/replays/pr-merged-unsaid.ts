import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * Two linked PRs merge between calls, and the exchange that follows is about other work and names neither. One merge
 * finishes its subject. The other is the first of two PRs, so its subject stays open.
 */
export const prMergedUnsaid: Replay = {
  name: 'pr-merged-unsaid',
  about:
    'A garden app with two features waiting on their linked PRs. A fetch finds both merged, and the reply is only about plant photos. The frost alert is finished. The watering schedule has its rain delay left, for a second PR.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    prs: [
      { ref: 'acme/garden#71', title: 'Warn about frost the evening before' },
      { ref: 'acme/garden#72', title: 'Watering schedule, part 1: weekly plan' },
    ],
    ledger: {
      turn: 12,
      items: [],
      overview: overview({
        head: { title: 'Garden app 3.0', description: 'Adding plant photos' },
        subjects: [
          subject('s1', 'waits-on-other', 'Frost alert', 'in review', -50),
          subject('s2', 'waits-on-other', 'Watering schedule', 'plan in review, rain delay left', -45),
          subject('s3', 'working', 'Plant photos', 'camera works, album left', -20),
        ],
        lastLookAt: minutes(-15),
        goal: goal('Garden app 3.0 shipped', -4 * 60),
        milestones: [
          milestone('m1', 'working', 'Features merged', 'three left', -50),
          milestone('m2', 'queued', '3.0 shipped', 'after every feature merges', -4 * 60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm1', s3: 'm1' },
        prSubjects: { 'acme/garden#71': ['s1'], 'acme/garden#72': ['s2'] },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'the garden app 3.0 features, now plant photos',
      focusMatch: 'garden|photos?\\b|3\\.0\\b',
      goal: {
        text: 'Garden app 3.0 shipped',
        match: '3\\.0\\b|garden',
        milestones: [
          { id: 'ms-merged', name: 'Features merged', match: 'merged|features?\\b', state: 'working' },
          { id: 'ms-store', name: '3.0 shipped', match: 'shipped|store\\b', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'frost',
          names: ['Frost alert'],
          match: 'frost',
          state: 'waits-on-other',
          stands: 'in review',
          serves: 'ms-merged',
        }),
        piece({
          id: 'watering',
          names: ['Watering schedule'],
          match: 'watering',
          state: 'waits-on-other',
          stands: 'plan in review, rain delay left',
          serves: 'ms-merged',
        }),
        piece({
          id: 'photos',
          names: ['Plant photos'],
          match: 'photos?\\b',
          state: 'working',
          stands: 'camera works, album left',
          serves: 'ms-merged',
        }),
      ],
      prs: [
        { ref: 'acme/garden#71', holdsUp: ['frost'] },
        { ref: 'acme/garden#72', holdsUp: ['watering'] },
      ],
    },
  },
  steps: [
    {
      label: 'Both PRs merged since the last call, and the reply is only about plant photos',
      at: 0,
      events: [
        { pr: 'merged', ref: 'acme/garden#71' },
        { pr: 'merged', ref: 'acme/garden#72' },
      ],
      call: {
        kind: 'reply',
        person: 'How do the plant photos look now?',
        activity: ['Edited src/photos/Album.tsx', 'Ran: npm test -- photos (11 passed)'],
        reply:
          'Plant photos now have an album: each plant shows its photos by month. Captions are the last part, and I am writing them next.',
      },
      facts: {
        pieces: [
          { id: 'frost', state: 'done', stands: 'merged' },
          {
            id: 'watering',
            state: 'working',
            stands: 'plan merged, rain delay left',
            alsoRight: ['queued'],
          },
          { id: 'photos', stands: 'album works, captions left' },
        ],
        prs: [],
      },
      targets: ['marks-true', 'open-pieces-kept'],
    },
  ],
}
