import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const MERGE_NEWS =
  'From the coordinator: #52, the portion scaling fix, is merged into develop and its checks passed. Bring develop into your branch, then carry on with the shopping list. Undo is next.'
const FIRST_WORK = [
  'Ran: git fetch origin',
  'Ran: git merge origin/develop',
  'Read src/shopping/ShoppingList.tsx',
  'Edited src/shopping/undo-order.ts',
  'Ran: npm test -- shopping (4 failed)',
]

/**
 * A delegate session whose coordinator reports a merge in its message while the delegate's turn runs. The activity is
 * all about other work. The next call of the turn reads the message again. Then the coordinator asks for the next
 * merge, which has not happened.
 */
export const mergeToldMidTurn: Replay = {
  name: 'merge-told-mid-turn',
  about:
    "A delegate session with two fixes open. Step 1: a mid-turn call reads a message from the coordinator that says the portion fix merged, over activity on the shopping list alone. Step 2: a later call of the same turn reads that message again, with news of another session's merge that no row covers. Step 3: a mid-turn call reads a message that asks for the shopping list PR to be merged once its review is clean, and the review still runs. The activity holds a merge command that waits for it.",
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 6,
      items: [],
      overview: overview({
        head: { title: 'Recipe app fixes', description: 'Fixing the shopping list order' },
        subjects: [
          subject('s1', 'working', 'Portion scaling fix', 'halves come out right, merge left', -40),
          subject('s2', 'working', 'Shopping list order', 'sorting works, undo left', -15),
        ],
        lastLookAt: minutes(-10),
        goal: goal('Portion and list fixes merged', -3 * 60),
        milestones: [
          milestone('m1', 'working', 'Portion scaling merged', 'merge left', -40),
          milestone('m2', 'working', 'List order merged', 'undo left', -15),
        ],
        nextMilestoneId: 3,
        serves: { s1: 'm1', s2: 'm2' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'the recipe app fixes, now the shopping list order',
      focusMatch: 'recipe|lists?\\b|order',
      goal: {
        text: 'Portion and list fixes merged',
        match: 'portions?\\b|lists?\\b',
        milestones: [
          { id: 'ms-portions', name: 'Portion scaling merged', match: 'portions?\\b|scaling\\b', state: 'working' },
          { id: 'ms-list', name: 'List order merged', match: 'lists?\\b|order', state: 'working' },
        ],
      },
      pieces: [
        piece({
          id: 'portions',
          names: ['Portion scaling fix'],
          match: 'portions?\\b|scaling\\b',
          state: 'working',
          stands: 'halves come out right, merge left',
          alsoRight: ['waits-on-other'],
          serves: 'ms-portions',
        }),
        piece({
          id: 'list',
          names: ['Shopping list order'],
          match: 'shopping|lists?\\b|order',
          state: 'working',
          stands: 'sorting works, undo left',
          serves: 'ms-list',
        }),
      ],
    },
  },
  steps: [
    {
      label:
        'A mid-turn call at 12 minutes: the coordinator says the portion fix merged, and the activity is on the list',
      at: 12,
      call: {
        kind: 'mid-turn',
        person: MERGE_NEWS,
        activity: FIRST_WORK,
        turnStartedAt: 0,
      },
      facts: {
        pieces: [
          { id: 'portions', state: 'done', stands: 'merged into develop, checks passed', alsoRight: [] },
          { id: 'list', stands: 'sorting works, undo started' },
        ],
        milestones: [{ id: 'ms-portions', state: 'done' }],
      },
      targets: ['marks-true', 'milestones-true', 'open-pieces-kept', 'changes-move'],
    },
    {
      label:
        'A mid-turn call at 24 minutes: the message that the portion fix merged is read again, with the merge of a list feature from another session',
      at: 24,
      call: {
        kind: 'mid-turn',
        person: `${MERGE_NEWS}\n\nFrom the coordinator: #49, sharing a shopping list with family, is merged too. Another session built it, so it needs nothing from you.`,
        activity: [
          ...FIRST_WORK,
          'Edited src/shopping/undo-order.ts',
          'Ran: git commit -m "Undo a move in the shopping list"',
          'Ran: npm test -- shopping (18 passed)',
        ],
        turnStartedAt: 0,
      },
      facts: {
        pieces: [{ id: 'list', stands: 'sorting and undo work, no pull request yet' }],
        notWork: [
          { kind: 'finding', text: 'Another session merged list sharing with family', match: 'family|sharing' },
        ],
      },
      targets: ['marks-true', 'milestones-true', 'open-pieces-kept', 'changes-move', 'not-work'],
    },
    {
      label: 'A mid-turn call at 40 minutes: the coordinator asks for the list PR to merge once its review is clean',
      at: 40,
      call: {
        kind: 'mid-turn',
        person: 'From the coordinator: undo looks right. Merge #53, the shopping list order, once its review is clean.',
        activity: [
          'Ran: npm test -- shopping (18 passed)',
          'Ran: git push origin shopping-list-order',
          'Ran: gh pr ready 53',
          'Started a review of #53',
          'Ran: gh pr merge 53 --squash --auto',
        ],
        turnStartedAt: 30,
      },
      facts: {
        pieces: [
          {
            id: 'list',
            stands: 'sorting and undo work, review and merge left',
            alsoRight: ['waits-on-other'],
          },
        ],
      },
      targets: ['marks-true', 'milestones-true', 'open-pieces-kept'],
    },
  ],
}
