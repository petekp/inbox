import { expect, test } from 'bun:test'

import type { ReadSession } from '../../core/remote/herdr-read'
import { READ_LEASE_MS, ReadGate, heldAfter } from '../src/reads'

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
  const first = gate.ask('s1', true, 0)
  if (first === null) throw new Error('the first read of s1 did not start')
  expect(gate.ask('s2', true, 0)).not.toBeNull()
  expect(gate.ask('s1', true, 0)).toBeNull()
  expect(gate.ask('s1', false, 0)).toBeNull()
  expect(gate.next(first, 0)).toBe(false)
  expect(gate.next(first, 0)).toBeNull()
  const second = gate.ask('s1', true, 0)
  if (second === null) throw new Error('the second read of s1 did not start')
  expect(gate.ask('s1', false, 0)).toBeNull()
  gate.release(second)
  expect(gate.ask('s1', true, 0)).not.toBeNull()
})

test('a read that holds its session for the read lease, as one Herdr stopped does, gives way to the next, and its own end changes nothing', () => {
  const gate = new ReadGate()
  const stopped = gate.ask('s1', true, 0)
  if (stopped === null) throw new Error('the first read of s1 did not start')
  expect(gate.ask('s1', false, READ_LEASE_MS - 1)).toBeNull()
  const next = gate.ask('s1', true, READ_LEASE_MS)
  if (next === null) throw new Error('the read after the lease did not start')
  expect(gate.holds(stopped)).toBe(false)
  expect(gate.next(stopped, READ_LEASE_MS)).toBeNull()
  gate.release(stopped)
  expect(gate.ask('s1', true, READ_LEASE_MS)).toBeNull()
  expect(gate.next(next, READ_LEASE_MS)).toBe(false)
  expect(gate.ask('s1', true, READ_LEASE_MS * 2 - 1)).toBeNull()
})
