import { emptySession } from '../core/view/session-files'
import type { Case } from './case'
import { demo, herdr, only } from './seed-cases'

/** A goal with two milestones and a subject the goal does not need comes in, and 300 ms later its second milestone finishes. */
const MILESTONE_AFTER_GOAL: Case = herdr(emptySession(), [
  { is: 'key', key: 'left' },
  { is: 'wait', ms: 300 },
  {
    is: 'status',
    lines: [
      'NEW: working | Rename the settings page | x',
      'GOAL: Rename the settings page | working Release notes: ; queued Sync retries',
    ],
  },
  { is: 'wait', ms: 300 },
  { is: 'status', lines: ['MILESTONE: done | Sync retries | x'] },
])

/** Fixed cases from bugs the Herdr look's Status page had. */
export const STATUS_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'Remove on the Status goal 120 ms after w starts to fold a milestone',
    rule: 'connector-gap',
    detail: 'fit s1',
    issue: 1246,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'key', key: 'left' },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 120 },
        { is: 'click', on: 'button', n: 7, label: 'Remove' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'w on the Status tab, and w again 170 ms later as a folded milestone has left',
    rule: 'connector-gap',
    detail: 'fit s2-ask',
    issue: 1246,
    isOpen: false,
    case: {
      ...herdr(only(['d17']), [
        { is: 'key', key: 'left' },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 170 },
        { is: 'key', key: 'w' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'a new Status goal after Remove, as the path above a subject has faded out',
    rule: 'motion-id',
    detail: 'stroke s1 path top',
    issue: 1249,
    isOpen: false,
    case: {
      ...herdr({ ...demo, ledger: { ...demo.ledger, items: [], findings: [] } }, [
        {
          is: 'status',
          lines: [
            'HEAD: Rename the settings page | Zalgo',
            'SET: No | waits-on-other | a quote',
            'MILESTONE: working | Flaky test | accents',
            'DONE: Flaky test | Decide whether the background sync should retry on every network change or only after the person opens the app again, since retries drain the battery',
          ],
        },
        { is: 'key', key: 'left' },
        { is: 'click', on: 'button', n: 3, label: 'Remove' },
        { is: 'type', text: 'Yes' },
        { is: 'key', key: 'l' },
        { is: 'wait', ms: 153 },
        { is: 'key', key: '3' },
        { is: 'key', key: 'l' },
        {
          is: 'status',
          lines: [
            'SET: # Heading | queued | leading newlines',
            'HEAD: Mixed text | Ship it',
            'GOAL: Yes | done Settings page: Ship it; queued Sync retries',
          ],
        },
      ]),
      width: 220,
    },
  },
  {
    name: 'Remove on the Status goal while its text box comes back after Edit and Cancel',
    rule: 'cut',
    detail: 'No goal yet',
    issue: 1251,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'click', on: 'tab', n: 4 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'wait', ms: 597 },
        { is: 'click', on: 'button', n: 3 },
        { is: 'click', on: 'button', n: 7 },
      ]),
      outcomes: { deliver: ['rejected'], isHeldUntilRun: true, performFails: [true] },
      takeAfterMs: 600,
    },
  },
  {
    name: "Remove on the Status goal 200 ms into its text box's glide back after Cancel, taken at once",
    rule: 'cut',
    detail: 'No goal yet',
    issue: 1251,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'click', on: 'tab', n: 4 },
        { is: 'wait', ms: 600 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'wait', ms: 597 },
        { is: 'click', on: 'button', n: 3 },
        { is: 'wait', ms: 200 },
        { is: 'click', on: 'button', n: 7 },
      ]),
      outcomes: { deliver: ['rejected'], isHeldUntilRun: true, performFails: [true] },
      takeAfterMs: 20,
    },
  },
  {
    name: 'a Status milestone that finishes 300 ms after the goal came in, with a subject the goal does not need',
    rule: 'motion-id',
    detail: 'stroke m1 path bottom became stroke m1 path top',
    issue: 980,
    isOpen: false,
    case: MILESTONE_AFTER_GOAL,
  },
  {
    name: 'the Status path above a milestone when another finishes 300 ms after the goal came in',
    rule: 'connector-gap',
    detail: 'a connector in fit m1 breaks',
    issue: 1264,
    isOpen: false,
    case: MILESTONE_AFTER_GOAL,
  },
  {
    name: "a milestone's done count after a subject is linked to it, as another milestone finishes",
    rule: 'cut',
    detail: '"0 of 1 done"',
    issue: 1265,
    isOpen: false,
    case: herdr(emptySession(), [
      { is: 'key', key: 'left' },
      { is: 'key', key: 'left' },
      {
        is: 'status',
        lines: [
          'NEW: working | Rename the settings page | x',
          'GOAL: Rename the settings page | working Release notes: ; queued Sync retries',
        ],
      },
      { is: 'key', key: 'right' },
      { is: 'wait', ms: 300 },
      { is: 'status', lines: ['SERVES: Rename the settings page | Release notes'] },
      { is: 'wait', ms: 16 },
      { is: 'status', lines: ['MILESTONE: done | Sync retries | x'] },
    ]),
  },
  {
    name: 'Explain on a task, then the Status tab, and Right as the look comes to rest',
    rule: 'vanish',
    detail: 'the status under the buttons "Explaining…" in d16',
    issue: 1272,
    isOpen: false,
    case: {
      ...herdr(
        {
          ...demo,
          ledger: {
            ...demo.ledger,
            items: demo.ledger.items.filter(i => i.id === 'd16'),
            findings: demo.ledger.findings.filter(f => f.id === 'd23'),
          },
        },
        [
          { is: 'click', on: 'button', n: 4 },
          { is: 'click', on: 'tab', n: 0 },
          { is: 'wait', ms: 144 },
          { is: 'wait', ms: 47 },
          { is: 'wait', ms: 476 },
          { is: 'key', key: 'right' },
        ],
      ),
      outcomes: {
        deliver: ['accepted', 'rejected', 'accepted', 'rejected', 'accepted', 'accepted', 'accepted', 'rejected'],
        isHeldUntilRun: false,
        performFails: [true, false, false, false, true, false, true, false],
      },
      width: 220,
    },
  },
  {
    name: 'an answer on a question, then the Status tab after 4.5 s, and w',
    rule: 'vanish',
    detail: 'the line "1" in m3',
    issue: 1273,
    isOpen: false,
    case: {
      ...herdr(only(['d11']), [
        { is: 'click', on: 'button', n: 7 },
        { is: 'wait', ms: 4540 },
        { is: 'click', on: 'tab', n: 4 },
        { is: 'key', key: 'w' },
      ]),
      outcomes: {
        deliver: ['rejected', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'rejected', 'accepted'],
        isHeldUntilRun: true,
        performFails: [false, false, false, false, false, false, false, false],
      },
      takeAfterMs: 600,
      width: 10,
    },
  },
  {
    name: 'w on the Status tab, then a Status answer moves the only subject off the folded milestone',
    rule: 'vanish',
    detail: 'the line "1" in m1',
    issue: 1273,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'key', key: 'left' },
        {
          is: 'status',
          lines: [
            'NEW: working | Rename the settings page | x',
            'GOAL: Rename the settings page | working Release notes: ; queued Sync retries',
          ],
        },
        { is: 'wait', ms: 400 },
        { is: 'status', lines: ['SERVES: Rename the settings page | Release notes'] },
        { is: 'wait', ms: 1000 },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 1000 },
        { is: 'status', lines: ['SERVES: Rename the settings page | -'] },
        { is: 'wait', ms: 1000 },
      ]),
      takeAfterMs: 80,
    },
  },
  {
    name: 'a row clicked in the same frame as View task, as the agent closes it',
    rule: 'cut',
    detail: 'status above d11',
    issue: 1276,
    isOpen: false,
    case: herdr(only(['d11', 'd14', 'd15']), [
      { is: 'click', on: 'tab', n: 4, label: 'overview' },
      { is: 'click', on: 'button', n: 7, label: 'View task' },
      { is: 'click', on: 'row', n: 4, label: 'd11' },
      { is: 'close', n: 3, reason: 'Done' },
    ]),
  },
  {
    name: 'a goal sent from the empty Status page',
    rule: 'cut',
    detail: '"Sending…"',
    issue: 1283,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'click', on: 'tab', n: 0, label: 'overview' },
        { is: 'click', on: 'button', n: 2, label: 'Set a goal' },
        { is: 'key', key: 'k' },
        { is: 'key', key: 'enter' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'Set a goal pressed again while a goal sends from the empty Status page',
    rule: 'cut',
    detail: '"Sending…"',
    issue: 1283,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'click', on: 'tab', n: 0, label: 'overview' },
        { is: 'click', on: 'button', n: 2, label: 'Set a goal' },
        { is: 'key', key: 'k' },
        { is: 'key', key: 'enter' },
        { is: 'click', on: 'button', n: 1, label: 'Set a goal' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'Remove on the Status goal 167 ms after w starts to fold',
    rule: 'connector-jump',
    detail: 'stroke s1 arm 1',
    issue: 1284,
    isOpen: false,
    case: {
      ...herdr(only(['d17']), [
        { is: 'click', on: 'tab', n: 0 },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 167 },
        { is: 'click', on: 'button', n: 7 },
      ]),
      takeAfterMs: 20,
    },
  },
]
