import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPress } from '../../core/view/press-reducer'
import type { RowPress } from '../../core/domain/presses'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import { recordItem } from '../../core/runtime/record-tool'
import { recordClose } from '../../core/runtime/tools'
import { CODEX } from '../src/texts'
import { emptyState } from '../src/state'
import { viewOf } from '../src/core'
import type { TabView } from '../src/core'
import { POLL_MS } from '../src/settle'
import { pendingCheck } from './pending'
import { buttons, named, task, window } from './row-actions-fixtures'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'

test('the actual Codex tab replaces actions and shortcuts while replying, restores a cancelled draft, sends its current words, keeps them when the send cannot be confirmed, keeps a done row in place past its Undo while the pointer moves on the list, folds it once the pointer rests, and folds a done row at once on a tab switch', async () => {
  const state = emptyState('renderer')
  state.ledger = task().ledger
  state.heard.startAt = 1
  state.presence = { ...state.presence, turnsStarted: 1, turnsApplied: 1 }
  document.body.innerHTML = '<div id="app"></div>'
  Object.defineProperty(window, '__inboxPage', { value: 'renderer-page', configurable: true })
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  Object.defineProperty(media, 'matches', { value: true })
  const globals = {
    parent: window.parent,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    KeyboardEvent: window.KeyboardEvent,
    ResizeObserver: window.ResizeObserver,
    sessionStorage: window.sessionStorage,
    matchMedia: () => media,
    getComputedStyle: window.getComputedStyle.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    DEMO_BUTTON: false,
    DEMO_RECORDING: false,
  }
  const previous = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })
  const presses: RowPress[] = []
  const deliver = (to: 'queued' | 'unconfirmed') => {
    const last = state.lastActions.i1
    if (last?.delivery?.state !== 'held') throw new Error('No message is held for i1.')
    state.lastActions.i1 = { ...last, delivery: { state: to, message: last.delivery.message } }
  }
  let pressesAnswered = 0
  let viewsAsked = 0
  let latestViewAnswered = 0
  const tabView = (holds?: Partial<Holds>): TabView => ({
    ...viewOf(state, Date.now(), {
      replies: holds?.replies ?? {},
      discarded: holds?.discarded ?? {},
      shownSince: holds?.shownSince ?? null,
      listInput: holds?.listInput ?? null,
    }),
    thread: state.sessionId,
    devPage: 'renderer-page',
    serverBuild: SERVER_BUILD,
    isFetchingPrs: false,
    isGhMissing: false,
  })
  window.parent.postMessage = message => {
    const request = message as {
      id?: number
      method: string
      params?: { name?: string; arguments?: { press?: RowPress } & Partial<Holds> }
    }
    if (request.id === undefined) return
    let result: unknown
    if (request.method === 'ui/initialize') result = {}
    else if (request.params?.name === 'inbox_view') result = { structuredContent: tabView(request.params.arguments) }
    else if (request.params?.name === 'inbox_press') {
      const press = request.params.arguments?.press
      assert.ok(press)
      presses.push(press)
      const applied = applyPress(state.ledger, state.lastActions[press.id], press, {
        now: Date.now(),
        turnsStarted: 1,
        sessionPrs: NO_SESSION_PRS,
        comparePage: '/plugin/dist/compare-page.html',
        compareInBackground: false,
        holdMs: 1000,
      })
      assert.ok(!('stale' in applied))
      state.ledger = applied.ledger
      if (applied.last) state.lastActions[press.id] = applied.last
      result = {
        structuredContent: {
          view: tabView(request.params.arguments),
          copy: null,
          error: null,
          note: null,
        },
      }
    } else throw new Error(`Unexpected request: ${request.method} ${request.params?.name ?? ''}`)
    const view = request.params?.name === 'inbox_view' ? ++viewsAsked : null
    queueMicrotask(() => {
      window.dispatchEvent(new window.MessageEvent('message', { data: { jsonrpc: '2.0', id: request.id, result } }))
      if (request.params?.name === 'inbox_press') pressesAnswered++
      if (view !== null) latestViewAnswered = view
    })
  }
  const root = document.getElementById('app')!
  const until = async (ready: () => boolean) => {
    const isPending = pendingCheck(ready)
    while (isPending()) await new Promise<void>(resolve => setTimeout(resolve, 10))
  }
  const nextViewDrawn = async () => {
    const asked = viewsAsked
    await until(() => latestViewAnswered > asked)
  }
  const available = async (label: string) => {
    await until(() => buttons(root).some(b => b.textContent === label))
    return named(root, label)
  }
  try {
    await import('../src/tab')
    await until(() => buttons(root).some(b => b.textContent === 'Reply'))
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }))
    await until(() => presses.length === 1)
    assert.deepEqual(presses[0], { action: 'explain', id: 'i1' })
    assert.equal(state.ledger.items[0]?.id, 'i1')
    assert.equal(state.lastActions.i1?.kind, 'talk')
    named(root, 'Reply').click()
    const input = root.querySelector('textarea')
    assert.ok(input !== null)
    assert.ok(document.activeElement === input, 'the reply field has focus')
    assert.deepEqual(
      buttons(root)
        .map(b => b.textContent)
        .filter(label => ['Run tests', 'Done', 'Reply', 'Explain'].includes(label ?? '')),
      [],
    )
    named(root, 'Cancel').focus()
    named(root, 'Cancel').dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
    named(root, 'Cancel').dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }))
    assert.equal(presses.length, 1)
    named(root, 'Send').click()
    assert.equal(presses.length, 1)
    assert.ok(root.querySelector('textarea') === input, 'the reply field was replaced')
    input.value = '  Waiting for access  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    named(root, 'Cancel').click()
    assert.ok(root.querySelector('textarea') === null, 'the reply field is still drawn')
    named(root, 'Reply').click()
    assert.equal(root.querySelector('textarea')!.value, '  Waiting for access  ')
    assert.ok(document.activeElement === root.querySelector('textarea'), 'the reply field has focus')
    named(root, 'Send').click()
    await until(() => state.lastActions.i1?.kind === 'handoff' && root.querySelector('textarea') === null)
    assert.deepEqual(presses, [
      { action: 'explain', id: 'i1' },
      { action: 'type', id: 'i1', text: 'Waiting for access' },
    ])
    assert.equal(state.ledger.items[0]?.id, 'i1')
    assert.ok(root.querySelector('textarea') === null, 'the reply field is still drawn')

    const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
    assert.match(root.querySelector('.row.settled')?.textContent ?? '', /Sending: Waiting for access/)
    assert.equal(root.querySelector('.row.settled .response-arrow')?.getAttribute('aria-label'), 'Your reply')
    deliver('queued')
    await until(() => root.querySelector('.row:not(.settled) .line') !== null)
    root.querySelector<HTMLElement>('.row:not(.settled) .line')!.click()
    await pause(PRESS_GUARD_MS + 50)
    named(root, 'Reply').click()
    const unconfirmed = root.querySelector('textarea')!
    unconfirmed.value = 'Still blocked'
    unconfirmed.dispatchEvent(new Event('input', { bubbles: true }))
    named(root, 'Send').click()
    await until(() => pressesAnswered === 3 && root.querySelector('textarea') === null)
    deliver('unconfirmed')
    await until(() => root.querySelector('.row:not(.settled) .line') !== null)
    const title = root.querySelector<HTMLElement>('.row:not(.settled) .line')
    assert.ok(title !== null)
    title.click()
    await pause(PRESS_GUARD_MS + 50)
    named(root, 'Reply').click()
    const held = root.querySelector('textarea')!
    assert.equal(held.value, 'Still blocked')
    const unconfirmedAt = state.lastActions.i1!.at
    state.ledger = recordClose(CODEX, state.ledger, { id: 'i1', reason: 'the build passed' }, unconfirmedAt + 1, {
      lastActions: {},
      turnStartedAt: null,
    }).ledger
    await pause(POLL_MS + 100)
    assert.ok(root.querySelector('textarea') === held, 'the reply field was replaced')
    assert.equal(held.value, 'Still blocked')
    assert.ok(document.activeElement === held, 'the reply field has focus')
    assert.match(root.textContent ?? '', /Closed by Codex: the build passed/)
    assert.deepEqual(
      buttons(root)
        .map(b => b.textContent)
        .filter(label => label === 'Cancel' || label === 'Discard'),
      ['Discard'],
    )
    named(root, 'Discard').click()
    assert.ok(root.querySelector('textarea') === null, 'the reply field is still drawn')
    await until(() => !buttons(root).some(b => b.textContent === 'Reply' || b.textContent === 'Discard'))
    assert.doesNotMatch(root.textContent ?? '', /the build passed/)
    await nextViewDrawn()
    assert.doesNotMatch(root.textContent ?? '', /the build passed/)
    assert.equal(presses.length, 3)

    state.ledger = recordItem(
      CODEX,
      state.ledger,
      { kind: 'task', ask: 'Tag the release' },
      Date.now(),
      TOOL_FIELDS,
    ).ledger
    await until(() => (root.textContent ?? '').includes('Tag the release'))
    await until(() => root.querySelector('.row.selected') !== null)
    await pause(PRESS_GUARD_MS + 50)
    ;(await available('Done')).click()
    await until(() => buttons(root).some(b => b.textContent === 'Undo'))
    const tabNamed = (label: string) =>
      [...root.querySelectorAll<HTMLElement>('button.tab')].find(
        b => b.querySelector('.tab-word')?.textContent === label,
      )!
    const realNow = Date.now
    let clockAhead = 0
    Date.now = () => realNow() + clockAhead
    const moveOnList = () => {
      const list = root.querySelector('.list')
      if (list === null) throw new Error('the tab draws no list')
      list.dispatchEvent(new window.Event('pointermove', { bubbles: true }) as unknown as Event)
    }
    try {
      for (; clockAhead < SETTLED_MS; clockAhead += FOLD_QUIET_MS / 2) {
        moveOnList()
        await pause(20)
      }
      for (const startedAt = performance.now(); performance.now() - startedAt < POLL_MS + 100;) {
        moveOnList()
        await pause(FOLD_QUIET_MS / 4)
      }
      assert.match(
        root.querySelector('.row.settled')?.textContent ?? '',
        /Tag the release/,
        'a row under the pointer folded',
      )
      assert.ok(root.querySelector('.key.undo:not(.spent)') === null, 'Undo is still offered')
      assert.ok(root.querySelector('.key.undo.spent') !== null, 'the space of Undo closed under the pointer')
      await pause(FOLD_QUIET_MS + 400)
      assert.ok(root.querySelector('.row.settled') === null, 'a settled row is still drawn')
      assert.equal(state.ledger.closed.length, 2)

      state.ledger = recordItem(
        CODEX,
        state.ledger,
        { kind: 'task', ask: 'Publish the notes' },
        Date.now(),
        TOOL_FIELDS,
      ).ledger
      await until(() => (root.textContent ?? '').includes('Publish the notes'))
      await until(() => root.querySelector('.row.selected') !== null)
      await pause(PRESS_GUARD_MS + 50)
      ;(await available('Done')).click()
      await until(() => root.querySelector('.row.settled') !== null)
      tabNamed('Finds').click()
      tabNamed('Asks').click()
      assert.ok(root.querySelector('.row.settled') === null, 'a settled row is still drawn after a tab switch')
      await nextViewDrawn()
      assert.ok(root.querySelector('.row.settled') === null, 'a settled row is drawn again after a tab switch')
      assert.equal(state.ledger.closed.length, 3)
    } finally {
      Date.now = realNow
    }
  } finally {
    await window.happyDOM.abort()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
