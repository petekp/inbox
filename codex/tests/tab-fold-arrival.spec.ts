import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { SETTLED_MS } from '../../core/view/timing'
import { inTab, item } from './tab-harness'

test('a dismissed row that leaves when its Undo ends counts in its Closed fold from the draw its leave starts, and the fold and the empty note grow in together once its content has faded', async context => {
  await inTab(async ({ state, moves, fades, settle, after }) => {
    const only = item('i1', 'Check the build', 1)
    state.ledger = { ...state.ledger, items: [only] }
    await import('../src/tab')
    const { drawnRows } = await import('../src/tab-state')
    const { read } = await import('../src/tab-ui')
    await settle()
    await read()
    await settle()
    await after(600)
    state.ledger = {
      ...state.ledger,
      items: [],
      closed: [
        {
          id: only.id,
          kind: only.kind,
          ask: only.ask,
          outcome: 'dismissed',
          how: 'dismissed',
          at: Date.now(),
          item: only,
        },
      ],
    }
    await read()
    await settle()
    const fold = () => document.querySelector<HTMLElement>('[data-fold="task"]')
    const note = () => document.querySelector<HTMLElement>('.group-empty')
    const isLeaving = () => drawnRows.get(only.id)?.track.state === 'leaving'
    assert.equal(drawnRows.get(only.id)?.track.state, 'settling', 'the dismissed row does not settle in place')
    assert.ok(fold() === null, 'the fold counts a row still settled in place')
    moves.length = 0
    fades.length = 0
    let waited = 0
    while (!isLeaving() && waited < SETTLED_MS + 4000) {
      await after(FRAME_MS)
      waited += FRAME_MS
    }
    assert.ok(isLeaving(), 'the settled row never leaves')
    const leftAt = Date.now()
    assert.equal(
      fold()?.textContent?.trim(),
      '1 closed',
      'the fold does not count the row in the draw its leave starts',
    )
    assert.ok(note() !== null, 'the empty note does not come in the draw the leave starts')
    const endGrows = moves.filter(m => m.key === 'end-task')
    assert.ok(endGrows.length > 0, `the group's end does not grow: ${JSON.stringify(moves)}`)
    for (const m of endGrows)
      assert.ok(
        m.startsAt >= leftAt + LEAVE_FADE_MS - 2,
        `the group's end grows ${leftAt + LEAVE_FADE_MS - m.startsAt} ms before the row's space closes`,
      )
    const foldFade = fades.find(f => f.el === fold() && f.from === 0 && f.to === 1)
    assert.ok(foldFade, 'the fold shows at once instead of fading in')
    assert.ok(
      foldFade.startsAt >= leftAt + LEAVE_FADE_MS,
      `the fold fades in ${foldFade.startsAt - leftAt} ms after the leave starts`,
    )
    await after(ROW_STATE_MS.leaving + FRAME_MS)
    assert.equal(drawnRows.has(only.id), false, 'the row is still drawn after its leave')
    assert.equal(fold()?.textContent?.trim(), '1 closed')
  }, context)
})
