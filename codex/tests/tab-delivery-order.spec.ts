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
      assert.ok(typeof req?.id === 'number', 'Expected a host request')
      window.dispatchEvent(new window.MessageEvent('message', { data: { jsonrpc: '2.0', id: req.id, result } }))
    }
    const messages = () => posted.filter(m => m.method === 'ui/message')
    const texts = () => messages().map(m => (m.params.content as { text: string }[])[0]?.text)
    const reports = () => posted.filter(m => m.method === 'tools/call' && m.params.name === 'inbox_delivery')
    const reportIds = () => reports().map(m => (m.params.arguments as { deliveryId: string }).deliveryId)
    const read = () => {
      const start = posted.length
      const done = ui.read()
      const req = posted.slice(start).find(m => m.method === 'tools/call' && m.params.name === 'inbox_view')
      assert.ok(req)
      return async (view: ReturnType<typeof makeView>) => {
        answer(req, { structuredContent: view })
        await done
      }
    }

    await read()(makeView([]))
    assert.equal(tabState.thread, 'conv-1')
    const older = read()
    await read()(makeView([]))
    await older(makeView([{ deliveryId: 'late-1', text: 'kept answer' }]))
    assert.deepEqual(texts(), ['kept answer'])
    answer(messages()[0], {})
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(reportIds(), ['late-1'])
    answer(reports()[0], { structuredContent: { view: null } })

    const wrongThread = read()
    await read()(makeView([]))
    await wrongThread(makeView([{ deliveryId: 'late-2', text: 'wrong conv' }], 'conv-2'))
    assert.deepEqual(texts(), ['kept answer'])

    const staleGeneration = read()
    tabState.viewGeneration++
    await staleGeneration(makeView([{ deliveryId: 'late-3', text: 'stale gen' }]))
    await read()(makeView([{ deliveryId: 'fresh', text: 'before switch' }]))
    assert.deepEqual(texts(), ['kept answer', 'before switch'])

    await read()(makeView([], 'conv-2'))
    assert.equal(tabState.thread, 'conv-2')
    answer(messages()[1], {})
    await read()(makeView([], 'conv-2'))
    assert.deepEqual(reportIds(), ['late-1'])
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
      else (globalThis as Record<string, unknown>)[k] = v
    }
    await window.happyDOM.close()
  }
})
