import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withChild } from '../core/domain/status-children'
import { statusListRows } from '../core/view/status-folds'
import { seenSubjectIds } from '../core/view/status-page'
import type { SessionStatus } from '../types'
import { after, page } from './status-helpers'
import { DONE_WORK, withGoal } from './status-repeats-fixtures'

test('an open milestone over a done subject named alike draws that subject without its name while new, ahead of the named fold, and folds it into the done fold once seen, even alone', () => {
  const finished = (lines: string, look: number) => ({
    ...after(withGoal(), `SERVES: s2 | m3\nSERVES: s3 | m3\n${lines}`, 30),
    lastLookAt: look,
  })
  const rowsOf = (o: SessionStatus) => page(o, 50).goal?.milestones.find(m => m.id === 'm3')?.rows ?? []
  const fresh = page({ ...after(finished('DONE: s2 | script recorded', 20), DONE_WORK, 35), lastLookAt: 20 }, 50)
  const m = fresh.goal?.milestones.find(x => x.id === 'm3')

  expect(m).toMatchObject({ name: 'Demo script', subject: null })
  expect(m?.rows.find(r => r.id === 's2')).toMatchObject({ kind: 'subject', name: 'script recorded', text: null })
  expect(m?.rows.flatMap(r => (r.kind === 'fold' ? [r.text] : []))).toEqual(['Done: Voice over'])
  expect(statusListRows(fresh).filter(r => r.kind === 'subject' && r.name === 'Demo script')).toHaveLength(0)
  expect(rowsOf(finished('DONE: s2 | script recorded', 40))).toMatchObject([
    { kind: 'subject', id: 's3' },
    { kind: 'done-fold', id: 'm3-done', text: '1 done' },
  ])
  expect(rowsOf(finished('DONE: s2 | Demo script', 20)).map(r => r.id)).toEqual(['s3', 'm3-done'])
})

test('an open milestone’s new repeats keep each delegate row once, a third new repeat folds instead of being named, one folded at once counts as seen while its fold shows, and a done milestone’s subjects named alike keep their names', () => {
  const child = (ref: string, endedAt: number) => ({
    ref,
    kind: 'subagent' as const,
    name: `Delegate ${ref}`,
    startedAt: 31,
    endedAt,
    lastActivityAt: endedAt,
    delegateState: 'finished' as const,
  })
  const linkedTo = (o: SessionStatus, pairs: [string, string][]) =>
    pairs.reduce(
      (last, [ref, subject], n) =>
        after(withChild(last, child(ref, 36), 36), `LINK: c${o.nextChildId + n} | ${subject}`, 36),
      o,
    )
  const base = after(
    after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | script recorded', 30),
    DONE_WORK,
    35,
  )
  const withDelegates = {
    ...linkedTo(base, [
      ['a', 's2'],
      ['b', 's5'],
    ]),
    lastLookAt: 20,
  }
  const ids = statusListRows(page(withDelegates, 50)).map(r => r.id)
  const countOf = (id: string) => ids.filter(x => x === id).length

  expect([countOf('c1'), countOf('c2'), countOf('s2')]).toEqual([1, 1, 1])
  const bare = {
    ...linkedTo(after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | Demo script', 35), [['a', 's2']]),
    lastLookAt: 20,
  }
  const bareRows = page(bare, 50).goal?.milestones.find(m => m.id === 'm3')?.rows ?? []
  expect(bareRows.filter(r => r.id === 'c1')).toHaveLength(1)
  expect(bareRows.find(r => r.kind === 'done-fold')).toMatchObject({ subjectIds: ['s2'] })
  expect(bareRows.some(r => r.kind === 'subject' && r.id === 's2')).toBe(false)

  const three = {
    ...after(
      base,
      'NEW: done | Demo script cut | trimmed\nSERVES: s6 | m3\nNEW: done | Demo script final | approved\nSERVES: s7 | m3',
      36,
    ),
    lastLookAt: 20,
  }
  const threeRows = page(three, 50).goal?.milestones.find(m => m.id === 'm3')?.rows ?? []
  expect(threeRows.flatMap(r => (r.kind === 'fold' ? [r.text] : []))).toEqual(['Done: Script outline, Voice over'])
  expect(threeRows.find(r => r.kind === 'done-fold')).toMatchObject({ text: '1 more done', subjectIds: ['s2'] })

  const atOnce = {
    ...after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | Demo script', 30),
    lastLookAt: 20,
  }
  const fold = page(atOnce, 50)
    .goal?.milestones.find(m => m.id === 'm3')
    ?.rows.find(r => r.kind === 'done-fold')
  expect(fold && seenSubjectIds(fold)).toEqual(['s2'])

  const doneMilestone = {
    ...after(base, 'NEW: done | Demo script cut | trimmed\nSERVES: s6 | m3\nDONE: m3 | approved', 36),
    lastLookAt: 20,
  }
  const doneNames = (page(doneMilestone, 50).goal?.milestones.find(m => m.id === 'm3')?.rows ?? []).flatMap(r =>
    r.kind === 'subject' ? [r.name] : [],
  )
  expect(doneNames).toContain('Demo script cut')
  expect(doneNames).not.toContain('trimmed')
})
