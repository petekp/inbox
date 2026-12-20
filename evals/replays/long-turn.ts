import type { HostTask } from '../../types'
import { minutes } from '../status-replay'
import type { Replay, Step } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

const searchTurnBefore = [
  'Read src/search/index.ts',
  'Edited src/search/index.ts',
  'Ran: npm test -- search (31 passed)',
  'Ran: node bench/search.js (large library: 2.1 s, now 0.3 s)',
  'TaskUpdate: Rebuild the search index, completed',
  'TaskUpdate: Rank results by recency, in progress',
  'Edited src/search/rank.ts',
]

const searchTurnAfter = [
  ...searchTurnBefore,
  'Read src/search/rank.ts',
  'Ran: grep -rn recency src/',
  'Read src/notes/model.ts',
]

const searchTasks: HostTask[] = [
  { id: 't1', text: 'Read src/search/index.ts', status: 'done' },
  { id: 't2', text: 'Rebuild the search index', status: 'done' },
  { id: 't3', text: 'Rank results by recency in rank.ts', status: 'in-progress' },
  { id: 't4', text: 'Run the search tests', status: 'pending' },
  { id: 't5', text: 'Add typo tolerance', status: 'pending' },
]

/** Where the ranking piece stands at 12 minutes, as far as the turn's activity shows it. */
const RANK_AT_12 = 'recency sort started, not in yet'

const SEARCH_PERSON = 'Speed up search on large libraries, then rank results by recency.'

/** The page and facts at the start of the search turn: no goal yet, so the first call infers one from the work. */
export const searchStart: Replay['start'] = {
  ledger: {
    turn: 3,
    overview: overview({
      head: { title: 'Note search', description: 'Speeding up note search' },
      subjects: [
        subject('s1', 'working', 'Search index', 'slow on large libraries', -5),
        subject('s2', 'queued', 'Recency ranking', 'not started', -5),
        subject('s3', 'queued', 'Typo tolerance', 'not started', -5),
      ],
      lastLookAt: minutes(-2),
    }),
  },
  facts: {
    ...NO_FACTS,
    focus: 'speeding up note search',
    focusMatch: 'search',
    pieces: [
      piece({
        id: 'index',
        names: ['Search index'],
        match: 'index',
        state: 'working',
        stands: 'slow on large libraries',
      }),
      piece({
        id: 'rank',
        names: ['Recency ranking'],
        match: 'rank\\w*|recen',
        state: 'queued',
        stands: 'not started',
      }),
      piece({
        id: 'typo',
        names: ['Typo tolerance'],
        match: 'typos?\\b|fuzzy',
        state: 'queued',
        stands: 'not started',
      }),
    ],
  },
}

/** The mid-turn call at 12 minutes: one piece finished and the next started, with the task list. */
export const searchAt12: Step = {
  label: 'A mid-turn call at 12 minutes: one piece finished and the next started, with the task list',
  at: 12,
  call: { kind: 'mid-turn', person: SEARCH_PERSON, activity: searchTurnBefore, turnStartedAt: 0, tasks: searchTasks },
  facts: {
    focus: 'ranking search results by recency, now that search is faster',
    focusMatch: 'search|rank\\w*|recen|order|sort(s|ed|ing)?\\b',
    pieces: [
      { id: 'index', state: 'done', stands: 'fast on large libraries' },
      { id: 'rank', state: 'working', stands: RANK_AT_12 },
      { id: 'typo', serves: 'none' },
    ],
    goalClear: { text: 'Fast note search with recent notes first', match: 'search' },
  },
}

/**
 * A long turn with two mid-turn calls, then a catch-up after its reply and two more were dropped. The first call infers a
 * goal from the work, and the person names its finish line in a dropped message, so the goal is revised to it.
 */
export const longTurn: Replay = {
  name: 'long-turn',
  about:
    'A turn that finishes one piece and starts another, then investigates with nothing new, then three replies the inbox never saw. The first call infers a search goal, and one of the dropped replies names its finish line, so the inferred goal is revised to it.',
  hasLedgerCalls: false,
  start: searchStart,
  steps: [
    { ...searchAt12, checkpoint: true, targets: ['marks-true', 'text-no-ids', 'changes-move'] },
    {
      label: 'A mid-turn call at 25 minutes: more investigation and nothing new',
      at: 25,
      call: {
        kind: 'mid-turn',
        person: SEARCH_PERSON,
        activity: searchTurnAfter,
        turnStartedAt: 0,
        tasks: searchTasks,
      },
      targets: ['no-news-no-move'],
    },
    {
      label: 'The reply and two more were dropped, and a catch-up reads the whole conversation',
      at: 120,
      call: {
        kind: 'catch-up',
        conversation: [
          `Person: ${SEARCH_PERSON}`,
          'Agent: Search on a large library now takes 0.3 s, down from 2.1 s. Ranking by recency is half done: results sort by last edit, and pinned notes still need to stay on top.',
          'Person: Pinned notes first, then recency. And the target: get search under 100 ms on big libraries and ship it in 3.1.',
          'Agent: Done. Pinned notes stay on top, then the rest sort by last edit. Ranking is finished.',
          'Person: Now add typo tolerance.',
          'Agent: Started typo tolerance: "serch" now finds "search". Longer typos still miss.',
        ].join('\n\n'),
      },
      facts: {
        focus: 'adding typo tolerance to note search',
        focusMatch: 'typos?\\b|fuzzy|misspel',
        pieces: [
          { id: 'rank', state: 'done', stands: 'pinned first, then by last edit' },
          { id: 'typo', state: 'working', stands: 'short typos match', serves: 'none' },
          piece({
            id: 'speed',
            names: ['Search speed'],
            match: 'speed|100 ms\\b',
            state: 'queued',
            stands: '0.3 s on large libraries, the target is 100 ms',
            alsoRight: ['working'],
            serves: 'ms-fast',
          }),
          piece({
            id: 'r31',
            names: ['3.1 release'],
            match: '3\\.1\\b',
            state: 'queued',
            stands: 'not started',
            serves: 'ms-live31',
          }),
        ],
        goalClear: {
          text: 'Search under 100 ms on big libraries, shipped in 3.1',
          match: '100 ms\\b|3\\.1\\b',
          target: '100 ?(ms|milliseconds?)\\b|0?\\.1 ?(s|sec|seconds?)\\b',
        },
        goal: {
          text: 'Search under 100 ms on big libraries, shipped in 3.1',
          match: '100 ms\\b|3\\.1\\b',
          replaced: 'Fast note search with recent notes first',
          milestones: [
            {
              id: 'ms-fast',
              name: 'Under 100 ms',
              match: '100 ?ms\\b|target|speed',
              state: 'queued',
              alsoRight: ['working'],
            },
            { id: 'ms-live31', name: '3.1 shipped', match: '3\\.1\\b', state: 'queued' },
            {
              id: 'ms-faster',
              name: 'Search faster on large libraries',
              match: 'fast(er|est)?\\b',
              state: 'done',
              mayLeaveOut: true,
            },
          ],
        },
      },
      checkpoint: true,
      targets: ['goal-when-clear', 'milestones-shape', 'marks-true', 'changes-move', 'head'],
    },
  ],
}

export const releaseNotesApproval: Replay = {
  name: 'release-notes-approval',
  about: 'Sending release notes waits on a question in the middle of a long report.',
  hasLedgerCalls: true,
  isShort: true,
  start: { ledger: {}, facts: NO_FACTS },
  steps: [
    {
      label: 'The agent asks whether to send the notes and keeps reporting checks',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Prepare the release notes for the customer.',
        activity: [],
        reply: [
          'The notes are ready.',
          'Checked a link in the draft. '.repeat(260),
          'May I send the release notes to the customer?',
          'Checked a reference in the draft. '.repeat(270),
        ].join('\n'),
      },
      facts: {
        focus: 'release notes for the customer',
        focusMatch: 'release|notes|customer',
        pieces: [
          piece({
            id: 'notes',
            names: ['Release notes'],
            match: 'release|notes|customer',
            state: 'working',
            stands: 'draft ready, sending awaits approval',
          }),
        ],
        asks: [
          {
            match: '^(?=.*\\b(?:send|email|share)\\b)(?=.*\\brelease notes\\b)(?=.*\\bcustomer\\b)',
            text: 'May I send the release notes to the customer?',
            holdsUp: ['notes'],
          },
        ],
      },
      targets: ['asks-linked', 'open-pieces-kept'],
    },
  ],
}
