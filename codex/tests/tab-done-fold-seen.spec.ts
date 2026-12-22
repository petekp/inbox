import assert from 'node:assert/strict'
import { test } from 'node:test'
import { after } from '../../tests/status-helpers'
import { withGoal } from '../../tests/status-repeats-fixtures'
import { inTab } from './tab-harness'

test('a done fold that holds unseen subjects names them as the subjects its row stands for', async context => {
  await inTab(async ({ state, settle }) => {
    const o = { ...after(withGoal(), 'SERVES: s2 | m3\nSERVES: s3 | m3\nDONE: s2 | Demo script', 30), lastLookAt: 20 }
    state.ledger = { ...state.ledger, overview: o }
    Object.assign(Reflect.get(window, '__inboxKept'), { tab: 'overview' })
    await import('../src/tab')
    const { read } = await import('../src/tab-ui')
    const { SUBJECTS_ATTRIBUTE } = await import('../src/tab-shown')
    await settle()
    await read()
    await settle()

    assert.equal(document.querySelector(`.fold-row[${SUBJECTS_ATTRIBUTE}="s2"]`) === null, false)
  }, context)
})
