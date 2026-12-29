import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, foldButton, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('ten quick clicks on a Status fold turn it ten times', async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    setOverview(state, demoOverview(now))
    await openStatus({}, settle, after)
    const chevron = () => foldButton('done')?.querySelector('svg')?.outerHTML
    const forms = [chevron()]
    for (let detail = 1; detail <= 10; detail++) {
      foldButton('done')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }))
      await settle()
      forms.push(chevron())
    }
    assert.notEqual(forms[0], forms[1])
    assert.deepEqual(
      forms,
      forms.map((_, n) => forms[n % 2]),
    )
  }, context)
})
