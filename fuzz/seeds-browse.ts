import { emptySession } from '../core/view/session-files'
import type { Case, Ev } from './case'
import { herdr, omp, only } from './seed-cases'

const TWO_QUESTIONS: Ev[] = [
  { is: 'record', args: { kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'], rec: 'Yes' } },
  {
    is: 'record',
    args: { kind: 'question', ask: 'Which color for the band?', options: ['Blue', 'Gray'], rec: 'Blue' },
  },
]

const HELD_UNTIL_RUN = {
  outcomes: { deliver: ['accepted' as const], isHeldUntilRun: true, performFails: [false] },
}

/** Fixed cases where the person keeps using the list as the Undo or Cancel of a press they made runs out. */
export const BROWSE_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'an answer whose Cancel runs out while the pointer moves over the next question',
    rule: 'moves-in-use',
    issue: 2421,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        ...TWO_QUESTIONS,
        { is: 'wait', ms: 1500 },
        { is: 'click', on: 'button', n: 4, label: 'Yes' },
        { is: 'browse', ms: 8000 },
      ]),
      ...HELD_UNTIL_RUN,
    },
  },
  {
    name: 'an answer whose Cancel runs out after its tab was left and shown again, while the pointer moves',
    rule: 'moves-in-use',
    issue: 2421,
    isOpen: false,
    case: {
      ...herdr(only(['d12', 'd13']), [
        { is: 'key', key: 'b' },
        { is: 'key', key: 'left' },
        { is: 'key', key: 'right' },
        { is: 'browse', ms: 8000 },
      ]),
      takeAfterMs: 600,
    },
  },
  {
    name: 'an answer whose Cancel runs out while the person presses j and k',
    rule: 'moves-in-use',
    issue: 2421,
    isOpen: false,
    case: {
      ...omp([...TWO_QUESTIONS, { is: 'wait', ms: 500 }, { is: 'key', key: 'b' }, { is: 'browse', ms: 8000 }]),
      ...HELD_UNTIL_RUN,
    },
  },
]
