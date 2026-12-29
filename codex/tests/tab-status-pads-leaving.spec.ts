import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatusListRow } from '../src/tab-status-steps'
import { inTab } from './tab-harness'

const subject = (id: string, text: string | null): StatusListRow => ({
  kind: 'subject',
  id,
  depth: 0,
  mark: '',
  tone: null,
  isRunning: false,
  name: id,
  text,
  stall: null,
  merged: null,
  was: null,
  hasChildren: false,
  standsFor: null,
  ask: null,
})

async function spacingOf(rows: StatusListRow[], leaving: string | null) {
  const { drawnRows } = await import('../src/tab-state')
  const { listPads, rowPads } = await import('../src/tab-status-pads')
  const motionOf = (id: string) => `status-${id}`
  drawnRows.clear()
  if (leaving !== null) drawnRows.set(motionOf(leaving), { track: { state: 'leaving', since: 0, hasOpenForm: false } })
  const drawn = rowPads(rows, listPads(rows, motionOf, true), motionOf)

  return rows.flatMap((r, n) => {
    if (r.id === leaving) return []
    const pad = drawn[n]
    assert.ok(pad, `Missing spacing for ${r.id}`)
    return [pad]
  })
}

test('while a Status list row leaves, the rows beside it and above a fold take the spacing they keep once it is dropped', async context => {
  await inTab(async () => {
    const part: StatusListRow = { kind: 'part', id: 'p', depth: 0, text: 'Import', description: null }
    const [a, b, c] = [subject('a', 'where it stands'), subject('b', null), subject('c', 'more')]

    for (const rows of [
      [part, b, a, c],
      [a, part, b, c],
      [b, a, part, c],
      [part, a, c, b],
    ])
      assert.deepEqual(
        await spacingOf(rows, 'b'),
        await spacingOf(
          rows.filter(r => r !== b),
          null,
        ),
      )
  }, context)
})
