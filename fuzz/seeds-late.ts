import type { Case } from './case'
import { herdr, only } from './seed-cases'

/** Fixed cases from bugs the Herdr look had when its own timers fired late, as in a busy app. */
export const LATE_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'a spent Undo whose leave first draws a frame or more late',
    rule: 'vanish',
    detail: '"Undo" in d12',
    issue: 1260,
    isOpen: false,
    case: {
      ...herdr(only(['d12', 'd16']), [
        { is: 'click', on: 'button', n: 1, label: 'Bring it back' },
        { is: 'wait', ms: 193 },
        { is: 'key', key: 'b' },
        { is: 'wait', ms: 4800 },
      ]),
      takeAfterMs: 20,
      lateMs: 30,
    },
  },
  {
    name: 'an answer pressed on an open question while the look draws late',
    rule: 'fill-drop',
    detail: 'the background of d12',
    issue: 1262,
    isOpen: false,
    case: {
      ...herdr(only(['d12']), [{ is: 'click', on: 'button', n: 6, label: 'Bring it back' }]),
      takeAfterMs: 600,
      lateMs: 40,
    },
  },
]
