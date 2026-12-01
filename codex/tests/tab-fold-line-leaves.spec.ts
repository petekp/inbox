import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { inTab, item } from './tab-harness'
import { closedOf, fold } from './tab-fold-leave'

test('a line Reopen takes out of an open Closed fold leaves from its place, and the fold counts it until it has left, but never a line pushed past the shown lines, and Show earlier moves in the draw the hidden count changes', async context => {
  await inTab(async ({ state, settle, after, fades }) => {
    const kept = item('i1', 'Check the build', 9)
    const reopened = item('i2', 'Tag the release', 5)
    const [second, third, oldest, newest] = [
      item('i3', 'Write the notes', 4),
      item('i4', 'Bump the version', 3),
      item('i0', 'Read the log', 1),
      item('i5', 'Close the milestone', 6),
    ]
    const rest = [closedOf(oldest, 1), closedOf(third, 3), closedOf(second, 4)]
    state.ledger = { ...state.ledger, items: [kept], closed: [...rest, closedOf(reopened, 5)] }
    Object.assign(Reflect.get(window, '__inboxKept'), { unfolded: ['task'] })
    await import('../src/tab')
    const { drawnRows } = await import('../src/tab-state')
    const { read } = await import('../src/tab-ui')
    await settle()
    await read()
    await settle()
    await after(600)
    const line = (id: string) => document.querySelector<HTMLElement>(`[data-motion="fold-line-${id}"]`)
    assert.ok(line('i2') !== null, 'the open fold does not list the line')
    assert.equal(fold()?.textContent?.trim(), '4 closed')

    state.ledger = { ...state.ledger, items: [kept, reopened], closed: rest }
    fades.length = 0
    await read()
    await settle()
    assert.equal(drawnRows.get('fold-line-i2')?.track.state, 'leaving')
    assert.ok(line('i2')?.inert, 'the leaving line still takes presses')
    assert.ok(
      fades.some(f => f.el === line('i2') && f.to === 0),
      'the leaving line does not fade out',
    )
    assert.equal(
      drawnRows.get('fold-line-i0')?.track.state,
      'entering',
      'the line under the shown lines does not grow in',
    )
    assert.equal(fold()?.textContent?.trim(), '4 closed', 'the count drops while the line still shows')
    assert.equal(
      drawnRows.get('fold-earlier-task')?.track.state,
      'leaving',
      'Show earlier stays while the line it counted shows',
    )
    await after(ROW_STATE_MS.leaving + FRAME_MS)
    assert.ok(line('i2') === null, 'the line stays drawn after its leave')
    assert.equal(fold()?.textContent?.trim(), '3 closed')

    state.ledger = { ...state.ledger, closed: [...rest, closedOf(newest, 6)] }
    await read()
    await settle()
    assert.equal(drawnRows.get('fold-line-i0')?.track.state, 'leaving', 'the line pushed past the shown lines stays')
    assert.equal(fold()?.textContent?.trim(), '4 closed', 'the count takes in a line that is still in the fold twice')
    assert.equal(
      drawnRows.get('fold-earlier-task')?.track.state,
      'entering',
      'Show earlier waits for the pushed line to leave',
    )
    assert.equal(document.querySelector('button.earlier')?.textContent?.trim(), 'Show 1 earlier')
  }, context)
})
