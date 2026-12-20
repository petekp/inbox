import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DONE_FOLD_PAGE } from '../../core/view/status-folds'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import { longDoneFold } from '../../tests/view-contract-sessions'
import { viewOf } from '../src/core'
import { inTab } from './tab-harness'

test('a click on Show earlier at the end of an open done fold lists the rest of the fold at once and the line leaves', async context => {
  await inTab(async ({ state, settle, after }) => {
    state.ledger = { ...state.ledger, overview: longDoneFold(Date.now(), 'Codex').ledger.overview }
    const fold = viewOf(state, Date.now()).statusPage.rows.find(r => r.kind === 'done-fold')
    if (fold?.kind !== 'done-fold') throw new Error('no done fold')
    const oldest = fold.rows.at(-1)
    if (!oldest) throw new Error('an empty done fold')
    Object.assign(Reflect.get(window, '__inboxKept'), { tab: 'overview', statusUnfolded: [fold.id] })
    await import('../src/tab')
    const { read } = await import('../src/tab-ui')
    const { SUBJECTS_ATTRIBUTE } = await import('../src/tab-shown')
    await settle()
    await read()
    await settle()
    const earlier = () => document.querySelector<HTMLButtonElement>('button.earlier')
    const oldestRow = () => document.querySelector(`[${SUBJECTS_ATTRIBUTE}="${oldest.id}"]`)
    assert.equal(earlier()?.textContent, `Show ${fold.rows.length - DONE_FOLD_PAGE} earlier`)
    assert.equal(oldestRow() === null, true)

    earlier()?.click()
    await settle()

    assert.equal(oldestRow() === null, false)
    assert.equal(Boolean(earlier()?.closest('[inert]')), true, 'Show earlier vanishes instead of leaving in place')
    for (let t = 0; t <= ROW_STATE_MS.leaving; t += 100) await after(100)
    assert.equal(earlier() === null, true)
  }, context)
})
