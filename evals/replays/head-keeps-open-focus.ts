import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * The head's title is the name of a done subject, and it still names the focus, since a sibling subject is working on
 * the same feature. The person queues other work for after it.
 */
export const headKeepsOpenFocus: Replay = {
  name: 'head-keeps-open-focus',
  about:
    'The head is "Offline sync". Its first subject, also "Offline sync", is done, and "Sync conflicts" is working. The person asks for a settings toggle to turn sync off once conflicts are done. The head stays on offline sync.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 5,
      overview: overview({
        head: { title: 'Offline sync', description: 'Adding offline sync to the notes app' },
        subjects: [
          subject('s1', 'done', 'Offline sync', 'edits saved offline and sent on reconnect', -20),
          subject('s2', 'working', 'Sync conflicts', 'merge rule drafted', -5),
        ],
        lastLookAt: minutes(-4),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'adding offline sync to the notes app',
      focusMatch: 'offline|sync\\w*|conflict',
      titleMatch: 'offline sync(s|ed|ing)?\\b',
      pieces: [
        piece({
          id: 'offline',
          names: ['Offline sync'],
          match: 'reconnect|saved offline',
          state: 'done',
          stands: 'edits saved offline and sent on reconnect',
        }),
        piece({
          id: 'conflicts',
          names: ['Sync conflicts'],
          match: 'conflict',
          state: 'working',
          stands: 'merge rule drafted',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person queues a settings toggle for after conflicts, and conflicts work goes on',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Good. Once conflicts are done, add a settings toggle that turns sync off.',
        activity: ['Edited src/sync/merge.ts'],
        reply:
          'Conflicts are still underway: the merge rule now keeps both edits when two devices change the same note. I will add the settings toggle once conflicts are done.',
      },
      facts: {
        pieces: [
          { id: 'conflicts', stands: 'both edits kept on a clash' },
          piece({
            id: 'toggle',
            names: ['Sync toggle', 'settings toggle'],
            match: 'toggle',
            state: 'queued',
            stands: 'not started',
          }),
        ],
      },
      targets: ['head-follows'],
    },
  ],
}
