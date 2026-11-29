import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inRefusal, REFUSAL, refusedAfter, row } from './tab-refusal'

test('the old answers fading out of a refused question draw no copy of the refusal, which only the new form shows', async context => {
  await inRefusal(context, async tab => {
    await refusedAfter(tab)
    const left = row().querySelector('.form-left')
    if (!left) throw new Error('the turned-back row draws no form it leaves')
    assert.ok(!left.textContent?.includes(REFUSAL), 'the fading old answers show the refusal')
    assert.equal(document.querySelectorAll('[data-motion="status-i1"]').length, 1)
  })
})
