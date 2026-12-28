import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

/**
 * The page shows each open milestone as a step, with who has it and what happens next. One step is the agent's, one
 * waits on someone outside the session, and the plan leaves an approval in the last to the person. Then the first step
 * finishes and the outside party answers, so the second step passes to the agent.
 */
export const stepsLeft: Replay = {
  name: 'steps-left',
  about:
    'A goal to put bird sounds in 4.6, with "Sound player works", "Recordings licensed and in" and "4.6 published". Step 1: the agent works on the player, Harbor Audio still has the licence request, and the reply says the person approves the store page before the agent publishes. Step 2: the player is done, Harbor Audio signed, and the agent adds the recordings.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 7,
      items: [],
      overview: overview({
        head: { title: 'Bird sounds', description: 'Adding bird sounds to the field guide app' },
        subjects: [
          subject('s1', 'working', 'Sound player', 'screen laid out, no sound yet', -40),
          subject('s2', 'waits-on-other', 'Bird recordings', 'licence request with Harbor Audio', -90),
        ],
        lastLookAt: minutes(-20),
        goal: goal('Bird sounds in 4.6', -3 * 60),
        milestones: [
          milestone('m1', 'working', 'Sound player works', 'screen laid out', -40),
          milestone('m2', 'waits-on-other', 'Recordings in app', 'licence request with Harbor Audio', -90),
          milestone('m3', 'queued', '4.6 published', 'after the player and the recordings', -3 * 60),
        ],
        nextMilestoneId: 4,
        serves: { s1: 'm1', s2: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'bird sounds for the field guide app',
      focusMatch: 'birds?\\b|sounds?\\b|field guide',
      goal: {
        text: 'Bird sounds in 4.6',
        match: 'bird sounds',
        milestones: [
          {
            id: 'ms-player',
            name: 'Sound player works',
            match: 'sound player|player',
            state: 'working',
            step: { who: [['agent']], nextMatch: 'several|multiple|clips?\\b|in a row\\b|consecutive|queu\\w*' },
          },
          {
            id: 'ms-recordings',
            name: 'Recordings in app',
            match: 'recordings',
            state: 'waits-on-other',
            step: {
              who: [[{ whoMatch: 'harbor' }], [{ whoMatch: 'harbor' }, 'agent']],
              nextMatch: 'signs?\\b|signing\\b|signature|licen[cs]\\w*|harbor',
            },
          },
          {
            id: 'ms-published',
            name: '4.6 published',
            match: '4\\.6\\b',
            state: 'queued',
            step: {
              who: [
                ['person', 'agent'],
                ['agent', 'person', 'agent'],
              ],
              nextMatch:
                'approve[sd]?\\b|approving\\b|sign\\w* off\\b|approval,? (of|for|on|then|from|before|and)\\b|(your|person.?s|page) approval\\b|store page\\b',
            },
          },
        ],
      },
      pieces: [
        piece({
          id: 'player',
          names: ['Sound player'],
          match: 'sound player|player',
          state: 'working',
          stands: 'screen laid out, no sound yet',
          serves: 'ms-player',
        }),
        piece({
          id: 'recordings',
          names: ['Bird recordings'],
          match: 'recordings',
          state: 'waits-on-other',
          stands: 'licence request with Harbor Audio',
          serves: 'ms-recordings',
        }),
      ],
      decided: [],
    },
  },
  steps: [
    {
      label:
        'The player plays one clip, the licence waits on Harbor Audio, and the person approves the store page last',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Carry on with the player. How does the rest go from here?',
        activity: ['Edited SoundPlayer.swift', 'Ran: swift build'],
        reply: [
          'The player now plays a single clip. Playing several clips in a row comes next, and I am on it.',
          '',
          'The recordings cannot go in yet: Harbor Audio still has our licence request. Once they sign it, I add the recordings to the app.',
          '',
          'When both are in, I send you the store page to approve. After you approve it, I publish 4.6.',
        ].join('\n'),
      },
      facts: {
        pieces: [{ id: 'player', stands: 'plays one clip, several in a row left' }],
      },
      targets: ['step-lines-true'],
    },
    {
      label: 'The player is done, Harbor Audio signed, and the agent adds the recordings',
      at: 45,
      call: {
        kind: 'reply',
        person: 'Harbor Audio just signed the licence. Go ahead with the recordings.',
        activity: ['Edited SoundPlayer.swift', 'Ran: swift build', 'Ran: scripts/import-recordings.sh songbirds'],
        reply: [
          'The player is finished: it plays several clips in a row and keeps going with the screen locked.',
          '',
          'I have started on the recordings. The songbirds are in the app, and I am adding the owls and the waders now. The store page is still the last thing before 4.6.',
        ].join('\n'),
      },
      facts: {
        pieces: [
          { id: 'player', state: 'done', stands: 'plays several clips in a row, also with the screen locked' },
          { id: 'recordings', state: 'working', stands: 'songbirds in, owls and waders left' },
        ],
        milestones: [
          { id: 'ms-player', state: 'done' },
          {
            id: 'ms-recordings',
            state: 'working',
            step: {
              who: [['agent']],
              nextMatch:
                'owls?\\b|waders?\\b|remaining|birds?\\b|(the rest|other|more) (of the )?recordings\\b|the rest\\b',
            },
          },
        ],
      },
      targets: ['step-lines-true'],
    },
  ],
}
