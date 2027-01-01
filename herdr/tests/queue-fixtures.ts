import { NO_HOLDS } from '../../core/view/timing'
import type { PressKind } from '../../types'
import { sendingFeedback } from '../../core/view/unshown-press'
import { rowSignature } from '../src/out'
import type { Out } from '../src/out'
import type { PressQueue } from '../src/press-queue'
import type { PressTarget } from '../src/press-target'
import type { QueueIo } from '../src/queue-io'
import { AGENT, NOW, demoScreen } from './fixtures'

export function fakeIo(overrides: Partial<QueueIo> = {}) {
  const files = new Map<string, string>()
  const woken: [string, string][] = []
  const clock = { now: NOW }
  const io: QueueIo = {
    now: () => clock.now,
    random: () => 0.5,
    write: async (path, text) => (files.set(path, text), null),
    isGone: async path => !files.has(path),
    claim: async path => files.delete(path),
    wake: async (terminal, pressId) => void woken.push([terminal, pressId]),
    ...overrides,
  }
  return { io, files, woken, clock }
}

export const { view } = demoScreen()
const firstQuestion = view.needsYou.questions[0]
if (firstQuestion === undefined) throw new Error('the demo has no question')
export const rowId = firstQuestion.id
export const target: PressTarget = {
  appHome: '/app',
  sessionId: 's1',
  terminal: 't9',
  view,
  holds: NO_HOLDS,
  projectFolder: '/w',
  machine: null,
  when: [],
  agent: AGENT,
  isNotTakingPresses: false,
}
export const open = [{ kind: 'open' as const, target: '/w/plan.md', name: 'plan.md' }]
export const opts = (label: string, kind: PressKind | null, uiPressId: number) => ({
  effects: [],
  sender: 'session' as const,
  label,
  kind,
  uiPressId,
})

export const NO_TARGET = { refusal: 'this session ended.' }

export const endedOf = (queue: PressQueue) => queue.takeEnded('session').map(({ sender: _, ...ended }) => ended)

export const NEVER = { after: () => ({ cancel: () => undefined }) }

export function outOn(onRow: string, overrides: Partial<Out> = {}): Out {
  return {
    pressId: 'p5',
    sender: 'session',
    uiPressId: 5,
    rowId: onRow,
    path: '/x',
    action: 'discuss',
    kind: 'talk',
    label: 'Discuss',
    pending: sendingFeedback(NOW),
    result: null,
    machine: null,
    before: rowSignature(view, onRow),
    isStarted: true,
    isWritten: true,
    expiresAt: Infinity,
    waitingSince: NOW,
    opensUntil: null,
    isTaken: false,
    shown: null,
    behind: null,
    ...overrides,
  }
}
