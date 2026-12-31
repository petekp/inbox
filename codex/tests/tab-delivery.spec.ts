import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { h, render } from 'preact'

import { withDialogRow } from '../../core/view/dialog-row'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { SessionState } from '../src/state'
import { emptyState } from '../src/state'

function installGlobals(window: Window) {
  const prev = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    parent: (globalThis as { parent?: unknown }).parent,
    matchMedia: (globalThis as { matchMedia?: unknown }).matchMedia,
  }
  const matchMedia = () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  Object.assign(globalThis, { window, document: window.document, parent: window.parent, matchMedia })
  return async () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
      else (globalThis as Record<string, unknown>)[k] = v
    }
    await window.happyDOM.close()
  }
}

test('drainPendingMessages sends FIFO, deduplicates, retries failed reports without resending, and rejects without message capability', async () => {
  const window = new Window({ url: 'https://inbox.test/' })
  const restore = installGlobals(window)
  try {
    const posted: { id?: number; method: string; params: Record<string, unknown> }[] = []
    let failReport = false
    let acknowledge = () => {}
    const firstAck = new Promise<void>(resolve => (acknowledge = resolve))
    window.parent.postMessage = msg => {
      const req = msg as { id?: number; method: string; params: Record<string, unknown> }
      posted.push(req)
      if (typeof req.id !== 'number') return
      const ready = req.method === 'ui/message' ? firstAck : Promise.resolve()
      void ready.then(() => {
        if (req.method === 'tools/call' && req.params.name === 'inbox_delivery' && failReport) {
          window.dispatchEvent(
            new window.MessageEvent('message', {
              data: { jsonrpc: '2.0', id: req.id, error: { code: -32000, message: 'boom' } },
            }),
          )
          return
        }
        const result =
          req.method === 'ui/message' ? {} : { structuredContent: { view: null, copy: null, error: null, note: null } }
        window.dispatchEvent(new window.MessageEvent('message', { data: { jsonrpc: '2.0', id: req.id, result } }))
      })
    }
    const { tabState } = await import('../src/tab-state')
    const { clearDelivered, drainPendingMessages } = await import('../src/tab-delivery')
    clearDelivered(true)
    tabState.isDisposed = false
    tabState.isConnected = false
    tabState.thread = 'conv-1'
    tabState.hostCapabilities = {}

    const texts = () =>
      posted.filter(m => m.method === 'ui/message').map(m => (m.params.content as { text: string }[])[0]?.text)
    const reports = () =>
      posted
        .filter(m => m.method === 'tools/call' && m.params.name === 'inbox_delivery')
        .map(m => {
          const { deliveryId, outcome } = m.params.arguments as { deliveryId: string; outcome: { state: string } }
          return [deliveryId, outcome.state]
        })
    const drain = async (messages: { deliveryId: string; text: string }[], thread = 'conv-1') => {
      drainPendingMessages(messages, () => undefined, thread)
      await new Promise(resolve => setImmediate(resolve))
    }
    const first = { deliveryId: 'd1', text: 'first' }
    await drain([first])
    assert.equal(posted.length, 0)

    tabState.isConnected = true
    tabState.hostCapabilities = { message: { text: {} } }
    await drain([{ deliveryId: 'wrong-thread', text: 'skip' }], 'conv-2')
    assert.equal(posted.length, 0)

    await drain([first, first, { deliveryId: 'd2', text: 'second' }])
    assert.deepEqual(texts(), ['first'])
    assert.deepEqual(reports(), [])
    acknowledge()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(texts(), ['first', 'second'])
    const accepted = [
      ['d1', 'accepted'],
      ['d2', 'accepted'],
    ]
    assert.deepEqual(reports(), accepted)
    const firstReport = posted.find(m => m.params.name === 'inbox_delivery')
    assert.ok(firstReport)
    assert.deepEqual((firstReport.params.arguments as { outcome: unknown }).outcome, {
      state: 'accepted',
      queuedId: null,
    })

    clearDelivered(false)
    await drain([first])
    assert.deepEqual(texts(), ['first', 'second'])
    assert.deepEqual(reports(), accepted)

    failReport = true
    await drain([{ deliveryId: 'r1', text: 'once' }])
    const retry = ['r1', 'accepted']
    assert.deepEqual(texts(), ['first', 'second', 'once'])
    assert.deepEqual(reports(), [...accepted, retry])

    failReport = false
    await drain([])
    assert.deepEqual(reports(), [...accepted, retry, retry])
    assert.deepEqual(texts(), ['first', 'second', 'once'])

    tabState.hostCapabilities = {}
    await drain([{ deliveryId: 'r2', text: 'blocked' }])
    assert.deepEqual(reports(), [...accepted, retry, retry, ['r2', 'rejected']])
    assert.deepEqual(texts(), ['first', 'second', 'once'])
  } finally {
    await restore()
  }
})

const LIMITED = {
  stop: {
    kind: 'api-error' as const,
    apiError: { cause: 'rate-limit' as const, text: '429' },
    detail: 'rate_limit',
    resets: null,
    at: 1_800_000_000_000 - 5_000,
  },
}
const AGENT_CLOSED = {
  presence: {
    ...emptySession().presence,
    activeTurn: { turn: 0, runner: null, at: 1_800_000_000_000 - 5_000, isLost: true as const },
  },
}

for (const [why, stopped, text] of [
  ['an API error', LIMITED, /The API is limiting requests\..*Resume/],
  ['a turn whose agent closed', AGENT_CLOSED, /The agent closed before it finished\..*Resume/],
] as const)
  test(`NeedsYou draws the stop of ${why} with Resume when supportsResume is true`, async () => {
    const window = new Window({ url: 'https://inbox.test/' })
    const restore = installGlobals(window)
    try {
      const { NeedsYou } = await import('../src/tab-groups')
      const now = 1_800_000_000_000
      const base = emptyState('s1')
      const session: SessionState = {
        ...base,
        ...emptySession(),
        ...stopped,
      }
      const view = {
        ...sessionView(session, now, SETTLED_MS, NO_HOLDS, {}, false, NO_SYNC_INPUTS),
        heard: 'heard' as const,
        at: now,
        source: { session, holds: NO_HOLDS, inputs: NO_SYNC_INPUTS },
        thread: 's1',
        devPage: 'ui://inbox/tab-000000000000',
        isFetchingPrs: false,
        isGhMissing: false,
        supportsResume: true,
      }
      const root = window.document.createElement('div')
      render(
        h(NeedsYou, {
          v: view,
          lists: {
            questions: [],
            tasks: [],
            prs: [],
            findings: [],
            findingGroups: [],
            counts: { needsYou: 0, findings: 0, prs: 0 },
          } as never,
          folds: {},
          now,
        }),
        root,
      )
      assert.match(root.textContent ?? '', text)
    } finally {
      await restore()
    }
  })

test('viewWithPresses preserves heard and the open dialog when its source session has neither', async () => {
  const { viewWithPresses } = await import('../src/core')
  const now = 1_800_000_000_000
  const agyLike = { ...emptyState('s1'), ...emptySession() }
  delete (agyLike as { heard?: unknown }).heard
  const v = {
    ...withDialogRow(
      sessionView(agyLike, now, SETTLED_MS, NO_HOLDS, {}, false, NO_SYNC_INPUTS),
      { kind: 'question', text: 'Tea or coffee?' },
      'Antigravity',
    ),
    heard: 'heard' as const,
    at: now,
    source: { session: agyLike, holds: NO_HOLDS, inputs: NO_SYNC_INPUTS },
    thread: 's1',
    devPage: '',
    isFetchingPrs: false,
    isGhMissing: false,
  }
  const next = viewWithPresses(v, [{ press: { action: 'dismiss', id: 'missing' }, at: now }], now)
  assert.equal(next.heard, 'heard')
  assert.deepEqual(
    next.needsYou.questions.map(row => row.title),
    ['Tea or coffee?'],
  )
})

test('isMcpPress keeps Codex long replies and step labels while replyTooLongError reports the limit and keeps the draft', async () => {
  const { isMcpPress, replyTooLongError } = await import('../../core/view/mcp-tab')
  const { reduceUi } = await import('../../core/view/ui-controller')
  const { freshUi } = await import('../../core/view/ui-controller-types')

  const longReply = { action: 'type' as const, id: 'i1', text: 'x'.repeat(8_001) }
  assert.equal(isMcpPress(longReply), true)
  assert.equal(isMcpPress({ action: 'step', id: 'i1', step: 0, label: 'x'.repeat(257) }), true)
  const err = replyTooLongError(longReply)
  assert.ok(err && err.includes('too long'))
  assert.equal(replyTooLongError({ action: 'type', id: 'i1', text: 'x'.repeat(8_000) }), null)

  const now = 1_800_000_000_000
  const session: SessionState = {
    ...emptyState('s1'),
    ...emptySession(),
    ledger: {
      ...emptySession().ledger,
      items: [
        {
          id: 'i1',
          kind: 'question',
          label: 'Notes?',
          ask: 'Notes?',
          context: 'Details.',
          options: ['Ok'],
          rec: null,
          helps: [],
          turn: 1,
          from: 'record',
          at: now,
        },
      ],
    },
  }
  const view = sessionView(session, now, SETTLED_MS, NO_HOLDS, {}, false, NO_SYNC_INPUTS)
  let ui = freshUi({ undoClock: 'session', runningMarks: 'pulse', titleTint: 'self', countsClicks: true }, 'needsYou')
  ui = reduceUi(ui, view, { type: 'open-field', id: 'i1' }, now).ui
  ui = reduceUi(ui, view, { type: 'edit-draft', id: 'i1', text: longReply.text }, now).ui
  const pressed = reduceUi(ui, view, { type: 'press', press: longReply, by: 'key' }, now)
  const pressCmd = pressed.commands.find(c => c.kind === 'press')
  assert.ok(pressCmd && pressCmd.kind === 'press')
  const settled = reduceUi(
    pressed.ui,
    view,
    {
      type: 'press-settled',
      pressId: pressCmd.pressId,
      outcome: { error: err, note: null, isUnconfirmed: false, isRowFailed: false },
    },
    now + 10,
  )
  assert.equal(settled.ui.typing, 'i1')
  assert.equal(settled.ui.drafts['i1']?.text, longReply.text)
  assert.equal(settled.ui.errors['i1']?.text, err)
})
