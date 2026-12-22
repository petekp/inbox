import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * One answer closes a subject of a milestone, writes the milestone open, and moves its other open subject off the
 * goal. The answer is fixed, since no model writes that shape on cue. Code closed the milestone anyway, since every
 * subject still linked to it was closed ([#1732](https://github.com/petekp/inbox/issues/1732)). A later answer that
 * changes nothing must leave it open too.
 */
export const milestoneOpenWorkMoved: Replay = {
  name: 'milestone-open-work-moved',
  about:
    'A goal to ship offline sync in 2.6: "Sync works" is working over the sync engine and its settings screen, and "2.6 published" is queued. The reply says the engine is on main, the settings screen moves to 2.7, and sync still needs its device tests. Then the person asks how the engine handles a note edited on two devices.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 12,
      items: [],
      overview: overview({
        head: { title: 'Notes app', description: 'Shipping offline sync in 2.6' },
        subjects: [
          subject('s1', 'working', 'Sync engine', 'merge queued', -20),
          subject('s2', 'working', 'Sync settings screen', 'layout drafted', -40),
        ],
        lastLookAt: minutes(-30),
        goal: goal('Offline sync in 2.6', -3 * 60),
        milestones: [
          milestone('m1', 'working', 'Sync works', 'engine and settings screen under way', -40),
          milestone('m2', 'queued', '2.6 published', 'after sync works', -3 * 60),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm1' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'offline sync for notes 2.6',
      focusMatch: 'notes|sync\\w*',
      goal: {
        text: 'Offline sync in 2.6',
        match: 'sync\\w*',
        milestones: [
          { id: 'ms-sync', name: 'Sync works', match: 'sync works', state: 'working' },
          { id: 'ms-published', name: '2.6 published', match: 'publish', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'engine',
          names: ['Sync engine'],
          match: 'engine',
          state: 'working',
          stands: 'merge queued',
          serves: 'ms-sync',
        }),
        piece({
          id: 'settings',
          names: ['Sync settings screen'],
          match: 'settings',
          state: 'working',
          stands: 'layout drafted',
          serves: 'ms-sync',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The engine lands, the settings screen moves to 2.7, and sync still needs its device tests',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Move the settings screen to 2.7. Sync can stay always on in 2.6.',
        activity: ['ran: gh pr merge 412 --merge', 'ran: git fetch -q origin', 'edited docs/release-2.6.md'],
        reply: [
          'The sync engine is on main. I moved the settings screen to the 2.7 plan, so sync stays always on in 2.6.',
          '',
          "Sync isn't ready yet: it still needs its device tests on iOS and Android before 2.6 can go out.",
        ].join('\n'),
        answer: [
          'DONE: s1 | on main',
          'SET: m1 | working | engine on main, device tests next',
          'SET: s2 | queued | moved to 2.7',
          'SERVES: s2 | -',
        ].join('\n'),
      },
      facts: {
        pieces: [
          { id: 'engine', state: 'done', stands: 'on main' },
          { id: 'settings', state: 'queued', stands: 'moved to 2.7', serves: 'none' },
        ],
      },
      targets: ['milestones-true'],
    },
    {
      label: 'The person asks how the engine handles a note edited on two devices, and nothing changes',
      at: 6,
      call: {
        kind: 'reply',
        person: 'What does the engine do with a note edited on two phones while both are offline?',
        activity: ['read src/sync/merge.ts'],
        reply:
          'It keeps the newer edit and saves the other as a copy in the same folder, named with the device it came from. Nothing is lost.',
      },
      targets: ['milestones-true', 'no-news-no-move'],
    },
  ],
}
