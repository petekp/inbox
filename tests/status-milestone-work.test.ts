import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { applyOps, applyStatus } from '../core/domain/status-ops'
import { after, NO_ASKS, opsOf } from './status-helpers'

test('work finished beside a choice the agent made alone leaves its milestone to the person until a DONE line for it', () => {
  const running = after(
    null,
    'GOAL: Every guest can edit the list | working Guests can edit; done List built\nNEW: working | Packing list | on the page\nSERVES: Packing list | Guests can edit',
    100,
  )
  const held = after(
    running,
    'DONE: s1 | guests read only\nDECIDED: Guests can only read the list | Edits were lost',
    200,
  )
  const edit = held.milestones.find(m => m.name === 'Guests can edit')

  expect(edit).toMatchObject({
    status: 'queued',
    step: { who: ['person'], work: 'Guests can edit', next: 'Guests can only read the list', at: 200 },
  })
  expect(held.goal?.metAt).toBeNull()

  const unrelated = after(held, 'NEW: done | Docs typo | fixed', 300)
  expect(unrelated.goal?.metAt).toBeNull()
  expect(after(unrelated, `DONE: ${edit?.id} | read-only is fine`, 400).goal?.metAt).toBe(400)
})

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

const RUNNING_GOAL =
  'GOAL: Notes show images, documented | working Images usable; queued Docs written\nNEW: working | Image attachments | photos load\nSERVES: Image attachments | Images usable'

const docsWritten = (o: ReturnType<typeof after> | null) => o?.milestones.find(m => m.name === 'Docs written')?.status

test('a DROP or DONE on a side fix that already closed keeps when it closed, so it still never closes its milestone', () => {
  const twoFixes = after(
    after(null, RUNNING_GOAL, 100),
    'DONE: Image attachments | photos display inline\nNEW: done | Docs typo | fixed\nSERVES: Docs typo | Docs written\nNEW: done | Docs link | fixed\nSERVES: Docs link | Docs written',
    200,
  )
  const folded = after(twoFixes, 'DROP: s3 | same fix | INTO s2', 300)
  const doneAfterDrop = after(folded, 'DONE: s3 | fixed', 400)

  expect(folded.subjects.find(s => s.id === 's3')).toMatchObject({ status: 'dropped', into: 's2', closedAt: 200 })
  expect(doneAfterDrop.subjects.find(s => s.id === 's3')).toMatchObject({ status: 'done', closedAt: 200 })
  for (const later of [folded, doneAfterDrop]) {
    expect(docsWritten(later)).toBe('queued')
    expect(later.goal?.metAt).toBeNull()
  }
})

test('open work dropped into a subject gives it its earlier opening, so renamed work that finishes closes its milestone', () => {
  const drafting = after(null, `${RUNNING_GOAL}\nNEW: working | Docs draft | outline\nSERVES: Docs draft | -`, 100)
  const renamed = after(
    drafting,
    'NEW: working | Docs page | written\nDROP: Docs draft | renamed | INTO Docs page\nDONE: Docs page | published\nSERVES: Docs page | Docs written',
    200,
  )

  expect(renamed.subjects.find(s => s.name === 'Docs page')).toMatchObject({ createdAt: 200, openedAt: 100 })
  expect(docsWritten(renamed)).toBe('done')
})

test('a side fix opened again in one answer and finished in a later one closes its milestone', () => {
  const sideFix = after(
    after(null, RUNNING_GOAL, 100),
    'NEW: done | Docs typo | fixed\nSERVES: Docs typo | Docs written',
    200,
  )
  const reopened = after(sideFix, 'SET: s2 | working | another typo on the setup page', 300)
  const finished = after(reopened, 'DONE: s2 | both typos fixed', 400)

  expect(reopened.subjects.find(s => s.id === 's2')).toMatchObject({ status: 'working', openedAt: 300 })
  expect(docsWritten(reopened)).toBe('working')
  expect(docsWritten(finished)).toBe('done')
})

test('a DONE on dropped work that was open before it was dropped closes it now, and closes its milestone after a SET on it', () => {
  const drafting = after(
    null,
    `${RUNNING_GOAL}\nNEW: working | Docs page | drafting\nSERVES: Docs page | Docs written`,
    100,
  )
  const dropped = after(drafting, 'DROP: s2 | not needed', 200)
  const resumed = after(dropped, 'SET: Docs written | working | docs back on', 300)
  const shipped = after(resumed, 'DONE: s2 | shipped after all', 400)

  expect(shipped.subjects.find(s => s.id === 's2')).toMatchObject({ status: 'done', closedAt: 400 })
  expect(docsWritten(resumed)).toBe('working')
  expect(docsWritten(shipped)).toBe('done')
})
