import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'

import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { SessionState } from '../src/state'
import { emptyState } from '../src/state'

test('out-of-order read still drains pendingMessages for the same conversation and generation', async () => {
  const window = new Window({ url: 'https://inbox.test/' })
  const prev = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    parent: (globalThis as Record<string, unknown>).parent,
    matchMedia: (globalThis as Record<string, unknown>).matchMedia,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    SERVER_BUILD: (globalThis as Record<string, unknown>).SERVER_BUILD,
    VERSION: (globalThis as Record<string, unknown>).VERSION,
    DEMO_BUTTON: (globalThis as Record<string, unknown>).DEMO_BUTTON,
    DEMO_RECORDING: (globalThis as Record<string, unknown>).DEMO_RECORDING,
  }
  try {
    window.document.body.innerHTML = '<div id="root"></div>'
    Object.assign(globalThis, {
      window,
      document: window.document,
      parent: window.parent,
      matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
      requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
      SERVER_BUILD: 'x',
      VERSION: '0',
      DEMO_BUTTON: false,
      DEMO_RECORDING: false,
    })
    ;(window as unknown as { __inboxPage?: string }).__inboxPage = 'p1'
    const posted: { id?: number; method: string; params: Record<string, unknown> }[] = []
    window.parent.postMessage = msg => {
      posted.push(msg as { id?: number; method: string; params: Record<string, unknown> })
    }
    const { tabState } = await import('../src/tab-state')
    const { clearDelivered } = await import('../src/tab-delivery')
    const ui = await import('../src/tab-ui')
    clearDelivered(true)
    tabState.draw = () => undefined
    tabState.isDisposed = false
    tabState.isConnected = true
    tabState.isActive = true
    tabState.hostCapabilities = { message: { text: {} } }
    const now = 1_800_000_000_000
    const s: SessionState = { ...emptyState('conv-1'), ...emptySession() }
    const makeView = (pendingMessages: { deliveryId: string; text: string }[], thread = 'conv-1') => ({
      ...sessionView(s, now, SETTLED_MS, NO_HOLDS, {}, false, NO_SYNC_INPUTS),
      heard: 'heard' as const,
      at: now,
      thread,
      devPage: 'p1',
      serverBuild: 'x',
      isFetchingPrs: false,
      isGhMissing: false,
      pendingMessages,
    })
    const answer = (req: { id?: number } | undefined, result: unknown) => {
      if (typeof req?.id !== 'number') return
      window.dispatchEvent(new window.MessageEvent('message', { data: { jsonrpc: '2.0', id: req.id, result } }))
    }
    const reads = () => posted.filter(m => m.method === 'tools/call' && m.params.name === 'inbox_view')
    const tick = () => new Promise(r => setTimeout(r, 20))

    void ui.read()
    await tick()
    answer(reads().at(-1), { structuredContent: makeView([]) })
    await tick()

    void ui.read()
    await tick()
    const older = reads().at(-1)
    void ui.read()
    await tick()
    const newer = reads().at(-1)

    answer(newer, { structuredContent: makeView([]) })
    await tick()
    answer(older, { structuredContent: makeView([{ deliveryId: 'late-1', text: 'kept answer' }]) })
    await tick()

    const sentTexts = posted
      .filter(m => m.method === 'ui/message')
      .map(m => (m.params.content as { text?: string }[] | undefined)?.[0]?.text ?? '')
    assert.deepEqual(sentTexts, ['kept answer'])

    void ui.read()
    await tick()
    const wrongThreadReq = reads().at(-1)
    void ui.read()
    await tick()
    answer(reads().at(-1), { structuredContent: makeView([]) })
    await tick()
    answer(wrongThreadReq, { structuredContent: makeView([{ deliveryId: 'late-2', text: 'wrong conv' }], 'conv-2') })
    await tick()

    void ui.read()
    await tick()
    const staleGenReq = reads().at(-1)
    tabState.viewGeneration++
    answer(staleGenReq, { structuredContent: makeView([{ deliveryId: 'late-3', text: 'stale gen' }]) })
    await tick()

    assert.equal(posted.filter(m => m.method === 'ui/message').length, 1)

    const switchMsg = posted.find(m => m.method === 'ui/message')
    void ui.read()
    await tick()
    answer(reads().at(-1), { structuredContent: makeView([], 'conv-2') })
    await tick()
    answer(switchMsg, {})
    await tick()
    void ui.read()
    await tick()
    answer(reads().at(-1), { structuredContent: makeView([], 'conv-2') })
    await tick()

    const reports = posted.filter(m => m.method === 'tools/call' && m.params.name === 'inbox_delivery')
    assert.deepEqual(reports, [])
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
      else (globalThis as Record<string, unknown>)[k] = v
    }
    await window.happyDOM.close()
  }
})
