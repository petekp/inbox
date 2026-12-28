import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, subject } from './builders'

/**
 * Two finished pieces merge. The reply says one reaches the person only with the next release, and says no such thing
 * of the other. The person also settles a choice themselves, which is no choice the agent made alone. Then the release
 * is out, and the first piece is in the person's app.
 */
export const builtNotIn: Replay = {
  name: 'built-not-in',
  about:
    "A budget app. Step 1: the spending chart is merged and reaches the person's phone only with 3.6, the currency picker fix is merged, and the person says to keep the old icon. Step 2: 3.6 is on the person's phone, with the spending chart in it.",
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 5,
      items: [],
      overview: overview({
        head: { title: 'Budget app', description: 'Adding a spending chart and fixing the currency picker' },
        subjects: [
          subject('s1', 'working', 'Spending chart', 'draws one month, checks left', -30),
          subject('s2', 'working', 'Currency picker', 'wrong default found', -30),
          subject('s3', 'queued', '3.6 release', 'after the spending chart', -60),
        ],
        lastLookAt: minutes(-20),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'the spending chart and the currency picker in the budget app',
      focusMatch: 'budget|spending|chart\\b|currency|3\\.6\\b',
      pieces: [
        piece({
          id: 'chart',
          names: ['Spending chart'],
          match: 'spending|chart\\b',
          state: 'working',
          stands: 'draws one month, checks left',
        }),
        piece({
          id: 'picker',
          names: ['Currency picker'],
          match: 'currency',
          state: 'working',
          stands: 'wrong default found',
        }),
        piece({
          id: 'release',
          names: ['3.6 release'],
          match: '3\\.6\\b',
          state: 'queued',
          stands: 'after the spending chart',
        }),
      ],
      decided: [],
    },
  },
  steps: [
    {
      label: 'The spending chart merges but waits for 3.6, the picker fix merges, and the person keeps the old icon',
      at: 0,
      call: {
        kind: 'reply',
        person: 'Keep the old icon, I like it better. Where are the other two?',
        activity: ['Ran: gh pr merge 41 --merge', 'Ran: gh pr merge 43 --merge'],
        reply: [
          'The old icon stays.',
          '',
          'The spending chart is merged. It is not on your phone yet: it comes with 3.6, which I have not started.',
          '',
          'The currency picker fix is merged too. It now starts on the currency of your country.',
        ].join('\n'),
      },
      facts: {
        pieces: [
          {
            id: 'chart',
            state: 'done',
            stands: 'merged, comes with 3.6',
            needsMatch:
              'v?3\\.6\\b|(next|new|the|an?|app) (app )?(release|version|update)\\b|(for|until|with|in) release\\b',
          },
          { id: 'picker', state: 'done', stands: 'merged, starts on your country', needsMatch: null },
        ],
      },
      targets: ['not-in-true', 'decided-true'],
    },
    {
      label: 'The person has 3.6 on their phone, with the spending chart in it',
      at: 60,
      call: {
        kind: 'reply',
        person: 'Go ahead with 3.6.',
        activity: ['Ran: scripts/release.sh 3.6', 'Ran: scripts/install-on-phone.sh'],
        reply: '3.6 is out and installed on your phone. I opened it there, and the spending chart draws every month.',
      },
      facts: {
        focus: 'the 3.6 release of the budget app',
        pieces: [
          { id: 'chart', needsMatch: null },
          { id: 'release', state: 'done', stands: 'out, and on the phone' },
        ],
      },
      targets: ['not-in-true'],
    },
  ],
}
