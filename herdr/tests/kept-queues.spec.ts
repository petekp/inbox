import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { emptySession } from '../../core/view/session-files'
import { MAX_KEPT_UI, freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK, keptQueues } from '../src/controller'
import { PressQueue, type QueueIo } from '../src/press-queue'
import { AGENT, NOW } from './fixtures'

const io: QueueIo = {
  now: () => NOW,
  random: () => 0.5,
  write: async () => null,
  isGone: async () => true,
  claim: async () => true,
  wake: async () => undefined,
}

test('a left session keeps its queue while a Copy result waits for its banner, among the sessions shown most recently, until a read says its host takes presses', () => {
  const copied = (id: string) => {
    const queue = new PressQueue(io)
    queue.copies.copy(
      { is: 'copy', id, text: `claude --resume ${id}`, name: 'the command' },
      { write_to_clipboard: () => undefined, notify: () => undefined },
    )
    return queue
  }
  const leftAt = (shownAt: number) => ({ ui: freshUi(HERDR_LOOK), shownAt })
  const s1 = copied('s1')
  const recent = Array.from({ length: MAX_KEPT_UI }, (_, i) => `r${i}`)
  const queues = { s1, ...Object.fromEntries(recent.map(id => [id, copied(id)])) }

  expect(Object.keys(keptQueues(queues, { s1: leftAt(NOW) }))).toContain('s1')
  const shownSince = Object.fromEntries(recent.map((id, i) => [id, leftAt(NOW + i + 1)]))
  expect(Object.keys(keptQueues(queues, { s1: leftAt(NOW), ...shownSince }))).not.toContain('s1')

  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  s1.copies.took(readSession(JSON.stringify(herdrEnvelope(source, emptySession()))))
  expect(Object.keys(keptQueues({ s1 }, { s1: leftAt(NOW) }))).toEqual([])
})
