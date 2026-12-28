import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { applyOps, applyStatus } from '../core/domain/status-ops'
import { stepBlocks } from '../core/domain/status-steps'
import { after, NO_ASKS, opsOf } from './status-helpers'

const LIST_GOAL =
  'GOAL: Every guest can edit the list | working Guests can edit; done List built\nNEW: working | Packing list | on the page\nSERVES: Packing list | Guests can edit'
const READ_ONLY = 'DECIDED: Guests can only read the list | Edits were lost'

function listGoal(source: 'inferred' | 'typed' = 'inferred') {
  const running = after(null, LIST_GOAL, 100)
  const { goal } = running
  const edit = running.milestones.find(m => m.name === 'Guests can edit')
  if (!goal || !edit) throw new Error('the answer set no goal')

  return { running: { ...running, goal: { ...goal, source } }, id: edit.id }
}

const milestoneIn = (o: ReturnType<typeof after>, id: string) => o.milestones.find(m => m.id === id)

test('work finished beside a choice the agent made alone leaves its milestone open, with no step made up for the person, until a DONE line for it', () => {
  const { running, id } = listGoal()
  const held = after(running, `DONE: s1 | guests read only\n${READ_ONLY}`, 200)

  expect(milestoneIn(held, id)?.status).toBe('queued')
  expect(milestoneIn(held, id)?.step).toBeUndefined()
  expect(stepBlocks(held).join('\n')).toContain(`${id} | ?`)
  expect(held.goal?.metAt).toBeNull()

  const unrelated = after(held, 'NEW: done | Docs typo | fixed', 300)
  expect(unrelated.goal?.metAt).toBeNull()
  expect(after(unrelated, `DONE: ${id} | read-only is fine`, 400).goal?.metAt).toBe(400)
})

test('a milestone whose last step is the person’s stays open when its work finishes in a later answer', () => {
  const { running, id } = listGoal()
  const asked = after(
    running,
    `SET: s1 | working | tests left\n${READ_ONLY}\nSET: ${id} | queued | read-only\nSTEP: ${id} | person | Accept read-only | You say whether it will do`,
    200,
  )
  const finished = after(asked, 'DONE: s1 | on the page', 300)
  const handedOver = after(finished, `STEP: ${id} | agent | Add editing | Agent adds editing`, 400)

  expect(milestoneIn(finished, id)?.status).toBe('queued')
  expect(stepBlocks(finished).join('\n')).toContain(`${id} | ?`)
  expect(milestoneIn(handedOver, id)?.status).toBe('queued')
  for (const o of [finished, handedOver]) expect(o.goal?.metAt).toBeNull()
})

test('a step the person starts and the agent ends is out of date once its work finishes, so the next answer closes the milestone', () => {
  const { running, id } = listGoal()
  const picking = after(
    running,
    `STEP: ${id} | person, then agent | Pick a logo | You pick one, the agent draws it`,
    200,
  )
  const drawn = after(picking, 'DONE: s1 | drawn', 300)

  expect(stepBlocks(drawn).join('\n')).toContain(`${id} | ?`)
  expect(after(drawn, `DONE: ${id} | logo on the list`, 400).goal?.metAt).toBe(400)
})

test('a choice written again in the same words still keeps the milestone open', () => {
  const { running } = listGoal()
  const chosen = after(running, `SET: s1 | working | tests left\n${READ_ONLY}`, 200)

  expect(after(chosen, `DONE: s1 | on the page\n${READ_ONLY}`, 300).goal?.metAt).toBeNull()
})

test('a GOAL line beside the finished work never replaces a typed goal a choice or a step for the person keeps unmet', () => {
  const { running, id } = listGoal('typed')
  const next =
    'NEW: queued | Printed copy | not started\nGOAL: Packing list printed | queued Print view ready; queued Printed copy checked\nSERVES: Printed copy | Print view ready'

  for (const held of [READ_ONLY, `STEP: ${id} | person | Accept read-only | You say whether it will do`]) {
    const { goal } = after(running, `DONE: s1 | on the page\n${held}\n${next}`, 200)
    expect(goal).toMatchObject({ text: 'Every guest can edit the list', metAt: null })
  }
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
