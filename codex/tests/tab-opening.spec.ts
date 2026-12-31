import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TAB_KEPT_MS } from '../../core/view/timing'
import { inTab, item } from './tab-harness'

const chosenTab = () => document.querySelector('.tab.shown')?.getAttribute('title') ?? 'none'

test('a Codex tab back in sight after a minute is on Asks at once when a question waits, and stays put for one that comes late', async context => {
  await inTab(async ({ window, state, settle, after }) => {
    let visibility = 'visible'
    Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
    const turn = (to: 'visible' | 'hidden') => {
      visibility = to
      window.document.dispatchEvent(new window.Event('visibilitychange'))
    }
    const pickStatus = async () => {
      document.querySelector<HTMLElement>('.tab[title="Status"]')?.click()
      await settle()
      assert.equal(chosenTab(), 'Status')
    }
    await import('../src/tab')
    await settle()

    await pickStatus()
    turn('hidden')
    await after(TAB_KEPT_MS)
    turn('visible')
    assert.equal(chosenTab(), 'Asks', 'the page comes back on Status while a question waits')
    await settle()
    assert.equal(chosenTab(), 'Asks')

    await pickStatus()
    turn('hidden')
    await after(TAB_KEPT_MS / 2)
    turn('visible')
    await settle()
    assert.equal(chosenTab(), 'Status', 'the page moves within a minute')

    state.ledger = { ...state.ledger, items: [] }
    turn('hidden')
    await after(TAB_KEPT_MS)
    const { parent } = window
    const answers = parent.postMessage
    let isReadHeld = true
    parent.postMessage = message => {
      const isRead = (message as { params?: { name?: string } }).params?.name === 'inbox_view'
      if (!isReadHeld || !isRead) answers.call(parent, message, '*')
    }
    turn('visible')
    await after(1_500)
    isReadHeld = false
    state.ledger = { ...state.ledger, items: [item('i3', 'Ship it now', Date.now())] }
    await after(10_000)
    assert.equal(chosenTab(), 'Status', 'a late answer moves the page while the person reads Status')
  }, context)
})
