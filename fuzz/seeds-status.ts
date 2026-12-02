import type { Case } from './case'
import { demo, herdr, only } from './seed-cases'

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
]
