import { expect, test } from 'bun:test'

import type { ReadSession } from '../../core/remote/herdr-read'
import { ReadGate, heldAfter } from '../src/reads'

const fileAt = (writtenAt: number) => ({ is: 'read', envelope: { writtenAt } }) as unknown as ReadSession

test('each file read replaces the one the look holds, even one with an earlier clock', () => {
  const held = { read: fileAt(20), unreachable: null }
  expect(heldAfter(held, fileAt(10), 'box', 0)?.read).toEqual(fileAt(10))
  expect(heldAfter(held, fileAt(30), 'box', 0)?.read).toEqual(fileAt(30))
})

test('a machine that stops answering keeps the last file and says since when, until it answers again', () => {
  const held = { read: fileAt(20), unreachable: null }
  const lost = heldAfter(held, { is: 'unreachable', why: 'gone' }, 'box', 5)
  expect(lost).toEqual({ read: held.read, unreachable: { machine: 'box', since: 5, why: 'gone' } })
  if (lost === null) throw new Error('no held state after an unreachable read')
  expect(heldAfter(lost, { is: 'unreachable', why: 'gone' }, 'box', 9)?.unreachable?.since).toBe(5)
  expect(heldAfter(lost, { is: 'unchanged' }, 'box', 9)).toEqual({ read: held.read, unreachable: null })
  expect(heldAfter(held, { is: 'unchanged' }, 'box', 9)).toBeNull()
})

test('one read runs at a time for a session, and the reads asked meanwhile run once after it', () => {
  const gate = new ReadGate()
  expect(gate.ask('s1', true)).toBe(true)
  expect(gate.ask('s2', true)).toBe(true)
  expect(gate.ask('s1', true)).toBe(false)
  expect(gate.ask('s1', false)).toBe(false)
  expect(gate.next('s1')).toBe(false)
  expect(gate.next('s1')).toBeNull()
  expect(gate.ask('s1', true)).toBe(true)
  expect(gate.ask('s1', false)).toBe(false)
  gate.release('s1')
  expect(gate.ask('s1', true)).toBe(true)
})
