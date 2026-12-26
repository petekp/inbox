import assert from 'node:assert/strict'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { SETTLED_MS } from '../../core/view/timing'
import type { Item } from '../../types'
import type { TestContext } from 'node:test'
import { inTab } from './tab-harness'

const closedOf = (x: Item, at: number) => ({
  id: x.id,
  kind: x.kind,
  ask: x.ask,
  outcome: 'dismissed',
  how: 'dismissed' as const,
  at,
  item: x,
})

type Harness = Parameters<Parameters<typeof inTab>[0]>[0]
type Leave = Harness & { leftAt: number; isGone: () => Promise<boolean> }

export async function leaveAfterUndo(
  context: TestContext,
  setup: { items: Item[]; dismissed: Item },
  check: (leave: Leave) => Promise<void>,
) {
  await inTab(async tab => {
    const { state, moves, fades, settle, after } = tab
    state.ledger = { ...state.ledger, items: setup.items, closed: [] }
    await import('../src/tab')
    const { drawnRows } = await import('../src/tab-state')
    const { read } = await import('../src/tab-ui')
    await settle()
    await read()
    await settle()
    await after(600)
    state.ledger = {
      ...state.ledger,
      items: setup.items.filter(x => x.id !== setup.dismissed.id),
      closed: [closedOf(setup.dismissed, Date.now())],
    }
    await read()
    await settle()
    const trackState = () => drawnRows.get(setup.dismissed.id)?.track.state
    assert.equal(trackState(), 'settling', 'the dismissed row does not settle in place')
    let waited = 0
    while (trackState() !== 'leaving' && waited < SETTLED_MS + 4000) {
      moves.length = 0
      fades.length = 0
      await after(FRAME_MS)
      waited += FRAME_MS
    }
    assert.equal(trackState(), 'leaving', 'the settled row never leaves')
    const isGone = async () => {
      await after(ROW_STATE_MS.leaving + FRAME_MS)
      return !drawnRows.has(setup.dismissed.id)
    }
    await check({ ...tab, leftAt: Date.now(), isGone })
  }, context)
}

export const groupTitleText = (): string =>
  Array.from(document.querySelectorAll('.group-title'), el => el.firstChild?.textContent ?? '').join(', ')

export function assertWaitsForLeave({ moves, leftAt }: Leave, key: string) {
  const grows = moves.filter(m => m.key === key)
  assert.ok(grows.length > 0, `${key} does not grow: ${JSON.stringify(moves)}`)
  for (const m of grows)
    assert.ok(
      m.startsAt >= leftAt + LEAVE_FADE_MS - 2,
      `${key} grows ${leftAt + LEAVE_FADE_MS - m.startsAt} ms before the row's space closes`,
    )
}
