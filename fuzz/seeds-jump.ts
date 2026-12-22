import type { Case } from './case'
import { emptySession } from '../core/view/session-files'
import { herdr, only } from './seed-cases'

/** Fixed cases from bugs the jump and swap-in-place rules found in the Herdr look. */
export const JUMP_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'w in the frame a question with a wrapping title arrives',
    rule: 'jump',
    detail: 'i25',
    issue: 1280,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'type', text: '' },
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: `https://example.com/${'path/'.repeat(13)}`,
            options: ['◆ ◇ ● ○'],
            context: '',
          },
        },
        { is: 'key', key: 'w' },
      ]),
      takeAfterMs: null,
    },
  },
  {
    name: 'the agent closing a question after its option press gave up at 15 s',
    rule: 'jump',
    detail: 'd13',
    issue: 1281,
    isOpen: false,
    case: {
      ...herdr(only(['d13']), [
        { is: 'click', on: 'button', n: 1, label: 'Yes' },
        { is: 'wait', ms: 18000 },
        { is: 'close', n: 0, answer: '`code` and **bold**' },
      ]),
      takeAfterMs: null,
    },
  },
  {
    name: 'z on a question with a wrapping title, just after its tab is shown',
    rule: 'jump',
    detail: 'fit title i25',
    issue: 1280,
    isOpen: false,
    case: {
      ...herdr(only(['d17']), [
        { is: 'click', on: 'tab', n: 2, label: 'findings' },
        { is: 'record', args: { kind: 'question', ask: 'a'.repeat(100), options: ['Yes', 'No'] } },
        { is: 'click', on: 'tab', n: 5, label: 'needsYou' },
        { is: 'key', key: '3' },
        { is: 'key', key: 'z' },
      ]),
      takeAfterMs: 2000,
      width: 40,
    },
  },
  {
    name: 'Reply just after Explain, read for a status that moves as the field opens',
    rule: 'jump',
    detail: '"Explaining…" in panel i1',
    issue: 1290,
    isOpen: false,
    case: herdr(emptySession(), [
      { is: 'record', args: { kind: 'task', ask: 'Calibrate eye tracking for the new lenses' } },
      { is: 'click', on: 'button', n: 2, label: 'Explain' },
      { is: 'wait', ms: 200 },
      { is: 'click', on: 'button', n: 1, label: 'Reply' },
    ]),
  },
  {
    name: 'a on a task, read for its "Sending…" as the host takes the press',
    rule: 'swap-in-place',
    detail: '"Sending…" in d18',
    issue: 1300,
    isOpen: false,
    case: {
      ...herdr(only(['d11', 'd14', 'd18', 'd19'], []), [
        { is: 'key', key: 'j' },
        { is: 'key', key: 'j' },
        { is: 'key', key: 'a' },
      ]),
      outcomes: { deliver: ['accepted'], isHeldUntilRun: true, performFails: [false] },
      takeAfterMs: 600,
    },
  },
]
