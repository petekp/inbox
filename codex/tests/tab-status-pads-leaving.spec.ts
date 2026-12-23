import assert from 'node:assert/strict'
import { test } from 'node:test'
import { padsWithoutLeaving } from '../../core/view/leave-hold'
import { statusRowPads } from '../../core/view/status-gaps'
import type { StatusRow } from '../../core/view/status-page'
import { inTab } from './tab-harness'

const subject = (id: string, text: string | null): StatusRow => ({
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
  foldCount: 0,
  standsFor: null,
  ask: null,
})

async function listSpacing(rows: StatusRow[], leaving: string[]) {
  const { firstRowPad, rowPads } = await import('../src/tab-status-line')
  const isLeaving = (r: StatusRow) => leaving.includes(r.id)
  const pads = padsWithoutLeaving(rows, isLeaving, statusRowPads)
  const drawn = rowPads(rows, pads, isLeaving)

  return {
    rows: rows.flatMap((r, n) => (isLeaving(r) ? [] : [drawn[n]])),
    firstPad: firstRowPad(rows, pads, isLeaving),
  }
}

test('while a Status list row leaves, a part beside it and the list top take the spacing they keep once it is dropped', async context => {
  await inTab(async () => {
    const part: StatusRow = { kind: 'part', id: 'p', depth: 0, text: 'Other work', description: null, isTitle: false }
    const [a, b, c] = [subject('a', 'where it stands'), subject('b', null), subject('c', 'more')]

    for (const rows of [
      [part, b, a, c],
      [a, part, b, c],
      [b, a, part, c],
    ]) {
      const afterDrop = rows.filter(r => r !== b)
      assert.deepEqual(await listSpacing(rows, ['b']), await listSpacing(afterDrop, []))
    }
  }, context)
})
