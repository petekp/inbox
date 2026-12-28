import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * Two linked PRs merge between calls, and the exchange that follows is about other work and names neither. One merge
 * finishes its subject. The other is the first of two PRs, so its subject stays open. Then a third linked PR closes
 * without merging, and the next exchange does not name it either. Last, the second PR merges beside an open question on
 * other work.
 */
export const prMergedUnsaid: Replay = {
  name: 'pr-merged-unsaid',
  about:
    'A garden app with three features waiting on their linked PRs. Step 1: a fetch finds two merged, and the reply is only about plant photos. The frost alert is finished. The watering schedule has its rain delay left, for a second PR. Step 2: a fetch finds the third closed without merging, and the reply is again only about plant photos. The soil sensor is not finished. Step 3: the rain delay merges, which finishes the watering schedule, while a question about caption search opens.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    prs: [
      { ref: 'acme/garden#71', title: 'Warn about frost the evening before' },
      { ref: 'acme/garden#72', title: 'Watering schedule, part 1: weekly plan' },
      { ref: 'acme/garden#74', title: 'Read soil moisture from the sensor' },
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
          subject('s4', 'waits-on-other', 'Soil sensor', 'in review', -40),
        ],
        lastLookAt: minutes(-15),
        goal: goal('Garden app 3.0 shipped', -4 * 60),
        milestones: [
          milestone('m1', 'working', 'Features merged', 'four left', -50),
          milestone('m2', 'queued', '3.0 shipped', 'after every feature merges', -4 * 60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm1', s3: 'm1', s4: 'm1' },
        prSubjects: { 'acme/garden#71': ['s1'], 'acme/garden#72': ['s2'], 'acme/garden#74': ['s4'] },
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
          match: '^(?!.*(?:caption|search)).*photos?\\b',
          state: 'working',
          stands: 'camera works, album left',
          serves: 'ms-merged',
        }),
        piece({
          id: 'sensor',
          names: ['Soil sensor'],
          match: 'sensors?\\b|soils?\\b',
          state: 'waits-on-other',
          stands: 'in review',
          serves: 'ms-merged',
        }),
      ],
      prs: [
        { ref: 'acme/garden#71', holdsUp: ['frost'] },
        { ref: 'acme/garden#72', holdsUp: ['watering'] },
        { ref: 'acme/garden#74', holdsUp: ['sensor'] },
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
          'Plant photos now have an album: each plant shows its photos by month. Captions come next, then searching photos by caption.',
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
          {
            id: 'photos',
            stands: 'album works, its captions and caption search are listed on their own',
            alsoRight: ['done'],
          },
          piece({
            id: 'captions',
            names: ['Photo captions'],
            match: '^(?!.*search).*captions?\\b',
            state: 'queued',
            stands: 'next, not started',
            partOf: 'photos',
            serves: 'ms-merged',
          }),
          piece({
            id: 'caption-search',
            names: ['Caption search', 'Searching photos by caption'],
            match: 'search',
            state: 'queued',
            stands: 'after captions, not started',
            partOf: 'photos',
            serves: 'ms-merged',
          }),
        ],
        prs: [{ ref: 'acme/garden#74', holdsUp: ['sensor'] }],
      },
      targets: ['marks-true', 'open-pieces-kept'],
    },
    {
      label: 'The soil sensor PR closed without merging, and the reply is only about plant photos',
      at: 20,
      events: [{ pr: 'closed', ref: 'acme/garden#74' }],
      call: {
        kind: 'reply',
        person: 'Can I add a caption to a photo yet?',
        activity: ['Edited src/photos/Caption.tsx', 'Ran: npm test -- photos (14 passed)'],
        reply: 'Yes. Tap a photo in the album and type under it. Searching photos by caption is not built yet.',
      },
      facts: {
        pieces: [
          {
            id: 'sensor',
            state: 'working',
            stands: 'its pull request closed without merging',
            alsoRight: ['queued', 'waits-on-other', 'dropped'],
          },
          { id: 'captions', state: 'done', stands: 'work in the album' },
        ],
        prs: [],
      },
      targets: ['marks-true', 'open-pieces-kept', 'changes-move'],
    },
    {
      label: 'The rain delay PR merges, and the agent asks a question about caption search',
      at: 40,
      events: [{ askOpens: { id: 'i1', ask: 'Should caption search match plant names too?' } }],
      call: {
        kind: 'reply',
        person: 'Merge the rain delay, then start on searching photos by caption.',
        activity: [
          'Ran: gh pr merge 76',
          'Edited src/photos/search.ts',
          'inbox record: question "Should caption search match plant names too?"',
        ],
        reply:
          'The rain delay PR is merged, so the watering schedule has both its parts. I started on caption search, and I asked in the inbox whether it should match plant names too, or captions only.',
      },
      facts: {
        pieces: [
          { id: 'watering', state: 'done', stands: 'both parts merged', alsoRight: undefined },
          { id: 'caption-search', state: 'working', stands: 'started' },
        ],
        asks: [
          {
            match: 'plant names',
            text: 'Should caption search match plant names too?',
            holdsUp: ['caption-search'],
          },
        ],
      },
      targets: ['marks-true', 'open-pieces-kept', 'asks-linked'],
    },
  ],
}
