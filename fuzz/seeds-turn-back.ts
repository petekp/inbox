import type { Case } from './case'
import { demo, herdr, only } from './seed-cases'

/** The demo session with only the items `ids` and the closed items `closedIds`. */
const withClosed = (ids: string[], closedIds: string[]): Case['session'] => {
  const s = only(ids)

  return { ...s, ledger: { ...s.ledger, closed: demo.ledger.closed.filter(c => closedIds.includes(c.id)) } }
}

/** Fixed cases from bugs in what a Herdr row shows as Undo or a press opens it, closes it or turns it back. */
export const TURN_BACK_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'u 16 ms after Done on a task, while the host holds its presses until it runs',
    rule: 'cut',
    detail: 'panel d17',
    issue: 1267,
    isOpen: false,
    case: {
      ...herdr(only(['d16', 'd17']), [
        { is: 'key', key: 'k' },
        { is: 'wait', ms: 160 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'key', key: 'u' },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'rejected'],
        isHeldUntilRun: true,
        performFails: [false, false, false, true, false, true, false, false],
      },
      takeAfterMs: 2000,
      width: 80,
    },
  },
  {
    name: 'Undo on a question 112 ms after Dismiss, with a press on the next row between',
    rule: 'cut',
    detail: 'panel d11',
    issue: 1267,
    isOpen: false,
    case: {
      ...herdr(withClosed(['d11', 'd12'], ['d10']), [
        { is: 'click', on: 'button', n: 6 },
        { is: 'key', key: 'enter' },
        { is: 'key', key: 'a' },
        { is: 'type', text: 'Rename the settings page' },
        { is: 'type', text: '🚀 Launch' },
        { is: 'type', text: 'Yes' },
        { is: 'wait', ms: 21 },
        { is: 'click', on: 'button', n: 6 },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'unconfirmed', 'accepted'],
        isHeldUntilRun: false,
        performFails: [true, true, false, false, false, true, false, false],
      },
      takeAfterMs: 600,
      width: 100,
    },
  },
  {
    name: "Undo after Dismiss in the frame the task's wrapped title starts to fade out",
    rule: 'fade-drop',
    detail: '"Calibrate eye tracking for the new lenses" in d17',
    issue: 1268,
    isOpen: false,
    case: {
      ...herdr(only(['d17']), [
        { is: 'click', on: 'button', n: 7 },
        { is: 'wait', ms: 109 },
        { is: 'click', on: 'button', n: 0 },
      ]),
      outcomes: {
        deliver: ['unconfirmed', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'unconfirmed'],
        isHeldUntilRun: false,
        performFails: [false, false, false, false, false, false, false, true],
      },
      takeAfterMs: 20,
      width: 80,
    },
  },
  {
    name: 'Enter in a reply field opened just after another press on the row',
    rule: 'press-shows',
    detail: 'the press "enter" on d15',
    issue: 1269,
    isOpen: false,
    case: {
      ...herdr(withClosed(['d14', 'd15'], ['d7', 'd8', 'd24', 'd10']), [
        { is: 'click', on: 'row', n: 1 },
        { is: 'wait', ms: 1458 },
        { is: 'click', on: 'button', n: 1 },
        { is: 'wait', ms: 150 },
        { is: 'wait', ms: 101 },
        { is: 'click', on: 'button', n: 4 },
        { is: 'key', key: 'z' },
        { is: 'key', key: 'm' },
        { is: 'wait', ms: 62 },
        { is: 'key', key: 'enter' },
      ]),
      outcomes: {
        deliver: ['accepted', 'unconfirmed', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted'],
        isHeldUntilRun: false,
        performFails: [false, false, false, false, false, true, false, true],
      },
      takeAfterMs: 2000,
      width: 60,
    },
  },
  {
    name: 'Undo on a dismissed question, then a click on another row while its panel still waits',
    rule: 'close-rise',
    detail: '"Reply" in d15',
    issue: 1270,
    isOpen: false,
    case: {
      ...herdr(only(['d14', 'd15']), [
        { is: 'click', on: 'button', n: 7 },
        { is: 'wait', ms: 16 },
        { is: 'click', on: 'button', n: 1 },
        { is: 'wait', ms: 47 },
        { is: 'wait', ms: 86 },
        { is: 'key', key: 'u' },
        { is: 'click', on: 'row', n: 7 },
      ]),
      outcomes: {
        deliver: ['accepted', 'rejected', 'accepted', 'accepted', 'accepted', 'unconfirmed', 'accepted', 'accepted'],
        isHeldUntilRun: true,
        performFails: [false, true, false, false, false, true, false, false],
      },
      takeAfterMs: 20,
      width: 40,
    },
  },
  {
    name: 'File issue on a finding whose host runs the press',
    rule: 'press-shows',
    detail: 'the press "File issue"',
    issue: 1271,
    isOpen: false,
    case: {
      ...herdr(withClosed(['d12', 'd13', 'd14', 'd15', 'd16', 'd18', 'd17'], ['d24', 'd10']), [
        {
          is: 'record',
          args: {
            kind: 'finding',
            finding_kind: 'opportunity',
            title: '├─ └─ │',
            detail:
              'https://example.com/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/path/',
          },
        },
        { is: 'close', n: 8, reason: 'No' },
        { is: 'click', on: 'tab', n: 6 },
        { is: 'click', on: 'row', n: 4 },
        { is: 'wait', ms: 835 },
        { is: 'click', on: 'button', n: 1 },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'rejected', 'unconfirmed', 'rejected', 'rejected', 'accepted', 'accepted'],
        isHeldUntilRun: false,
        performFails: [false, false, true, true, false, true, true, true],
      },
      takeAfterMs: 600,
      width: 10,
    },
  },
  {
    name: 'u at once after Done on a task selected 40 ms before, while the row it leaves still closes',
    rule: 'fade-drop',
    detail: '"Calibrate eye tracking for the new lenses" in d17',
    issue: 1268,
    isOpen: false,
    case: {
      ...herdr(only(['d16', 'd17']), [
        { is: 'key', key: 'k' },
        { is: 'wait', ms: 40 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'key', key: 'u' },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'rejected'],
        isHeldUntilRun: true,
        performFails: [false, false, false, true, false, true, false, false],
      },
      takeAfterMs: 2000,
      width: 80,
    },
  },
  {
    name: 'u at once after Done on a task selected 80 ms before, while the row it leaves still closes',
    rule: 'fade-drop',
    detail: '"Calibrate eye tracking for the new lenses" in d17',
    issue: 1268,
    isOpen: false,
    case: {
      ...herdr(only(['d16', 'd17']), [
        { is: 'key', key: 'k' },
        { is: 'wait', ms: 80 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'key', key: 'u' },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'rejected'],
        isHeldUntilRun: true,
        performFails: [false, false, false, true, false, true, false, false],
      },
      takeAfterMs: 2000,
      width: 80,
    },
  },
  {
    name: 'u at once after Done on a task selected 120 ms before, while the row it leaves still closes',
    rule: 'fade-drop',
    detail: '"Calibrate eye tracking for the new lenses" in d17',
    issue: 1268,
    isOpen: false,
    case: {
      ...herdr(only(['d16', 'd17']), [
        { is: 'key', key: 'k' },
        { is: 'wait', ms: 120 },
        { is: 'click', on: 'button', n: 0 },
        { is: 'key', key: 'u' },
      ]),
      outcomes: {
        deliver: ['accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'rejected'],
        isHeldUntilRun: true,
        performFails: [false, false, false, true, false, true, false, false],
      },
      takeAfterMs: 2000,
      width: 80,
    },
  },
  {
    name: "A click on another row as a question's panel fades in, just after its rest height changed in its last digits",
    rule: 'cut',
    detail: 'panel d15',
    issue: 1269,
    isOpen: false,
    case: {
      ...herdr(withClosed(['d11', 'd12', 'd15', 'd16'], ['d7', 'd8', 'd24', 'd10']), [
        { is: 'click', on: 'button', n: 0 },
        { is: 'wait', ms: 5558 },
        { is: 'key', key: 'b' },
        { is: 'click', on: 'button', n: 3 },
        { is: 'type', text: 'Ship it' },
        { is: 'key', key: 'y' },
        { is: 'wait', ms: 52 },
        { is: 'wait', ms: 99 },
        { is: 'wait', ms: 151 },
        { is: 'key', key: 'a' },
        { is: 'click', on: 'row', n: 7 },
      ]),
      outcomes: {
        deliver: ['accepted', 'rejected', 'accepted', 'unconfirmed', 'accepted', 'accepted', 'accepted', 'accepted'],
        isHeldUntilRun: false,
        performFails: [false, false, true, true, false, false, false, true],
      },
      takeAfterMs: 200,
      width: 80,
    },
  },
  {
    name: 'a row collapsed again as its panel ends a turned-back fade, after another row closes',
    rule: 'cut',
    detail: 'in its box panel d13',
    issue: 1278,
    isOpen: false,
    case: {
      ...herdr(only(['d13', 'd18']), [
        { is: 'key', key: 'k' },
        { is: 'wait', ms: 200 },
        { is: 'click', on: 'row', n: 2 },
        { is: 'wait', ms: 152 },
        { is: 'key', key: 'z' },
      ]),
      takeAfterMs: null,
    },
  },
  {
    name: 'a PR thread collapsed again as its panel ends a turned-back fade, after a check row closes',
    rule: 'cut',
    detail: 'in its box panel acme/visor#31 thread DT2',
    issue: 1278,
    isOpen: false,
    case: herdr(only([], ['acme/visor#31']), [
      { is: 'click', on: 'tab', n: 3, label: 'prs' },
      { is: 'click', on: 'row', n: 5 },
      { is: 'wait', ms: 300 },
      { is: 'click', on: 'row', n: 3 },
      { is: 'wait', ms: 151 },
      { is: 'key', key: 'z' },
    ]),
  },
]
