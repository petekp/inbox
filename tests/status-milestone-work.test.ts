import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { applyOps, applyStatus } from '../core/domain/status-ops'
import { opsOf, NO_ASKS, after } from './status-helpers'

test('a SERVES line places work the same answer started and finished under its milestone, and that work alone never closes the milestone or meets the goal', () => {
  const answer = [
    'GOAL: Notes support images and PDFs | done Images usable; working PDFs usable',
    'NEW: working | Image attachments | photos display inline',
    'SERVES: Image attachments | Images usable',
    'DONE: Image attachments | photos display inline',
    'NEW: working | PDF attachments | opening unfinished',
    'SERVES: PDF attachments | PDFs usable',
  ].join('\n')
  const applied = applyOps(null, opsOf(answer), 100, NO_ASKS)
  const running = after(
    null,
    'GOAL: Notes show images, documented | working Images usable; queued Docs written\nNEW: working | Image attachments | photos load\nSERVES: Image attachments | Images usable',
    100,
  )
  const sideFix = after(
    running,
    'DONE: Image attachments | photos display inline\nNEW: done | Docs typo | fixed\nSERVES: Docs typo | Docs written',
    200,
  )

  expect(applied.serves).toEqual({ s1: 'm1', s2: 'm2' })
  expect(sideFix.serves.s2).toBe('m2')
  expect(sideFix.milestones.map(m => [m.name, m.status])).toEqual([
    ['Images usable', 'done'],
    ['Docs written', 'queued'],
  ])
  expect(sideFix.goal?.metAt).toBeNull()
  const reopenedFix = after(sideFix, 'NEW: done | Docs typo | fixed again', 400)
  const noChange = parseStatus('NO CHANGE')
  if (noChange === null) throw new Error('NO CHANGE was not read as an answer')
  for (const later of [
    applyStatus(sideFix, noChange, 300, NO_ASKS),
    after(sideFix, 'NEW: working | Search | started', 300),
    reopenedFix,
    applyStatus(reopenedFix, noChange, 500, NO_ASKS),
  ]) {
    expect(later?.milestones.find(m => m.name === 'Docs written')?.status).toBe('queued')
    expect(later?.goal?.metAt).toBeNull()
  }
})
