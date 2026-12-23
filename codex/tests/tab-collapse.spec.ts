import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { updateState } from '../src/state'
import { makeServer } from '../src/server'
import TAB_HTML from '../src/tab.html'
import { fakeRunner, tempDir } from './helpers'
import { pendingCheck } from './pending'
import { builtTab } from './built-tab'
import { task } from './row-actions-fixtures'

test('the built tab closes the reply field of a row it collapses and keeps the draft, and two quick collapses stay collapsed whatever order the answers arrive in', async () => {
  const dir = tempDir()
  const { ledger } = task()
  const second = { ...ledger.items[0]!, id: 'i2', ask: 'Tag the release', helps: [], at: 2 }
  await updateState(dir, 'renderer', state => ({
    ...state,
    ledger: { ...ledger, items: [...ledger.items, second] },
    heard: { ...state.heard, startAt: 1 },
    presence: { ...state.presence, turnsStarted: 1, turnsApplied: 1 },
  }))
  const runner = fakeRunner(() => ({ code: 1, stdout: '', stderr: 'No external commands in this test' }))
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: Date.now,
    exec: runner.exec,
    tabHtml: TAB_HTML,
    fallbackCli: async () => '/codex',
    build: SERVER_BUILD,
  })
  const page = await handle({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://inbox/view' } })
  const resource = page!.result as { contents: { text: string }[] }
  const host = new Window({
    url: 'https://inbox.test/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      device: { prefersReducedMotion: 'reduce' },
    },
  })
  let isHolding = false
  const held: { name: string; deliver: () => Promise<void> }[] = []
  let pressesTaken = 0
  let viewsAsked = 0
  let latestViewTaken = 0
  host.parent.postMessage = message => {
    const request = message as Parameters<typeof handle>[0]
    if (typeof request.id !== 'number') return
    const response =
      request.method === 'ui/initialize'
        ? Promise.resolve({ jsonrpc: '2.0', id: request.id, result: {} })
        : handle({ ...request, params: { ...request.params, _meta: { thread_id: 'renderer' } } })
    const name = String(request.params?.name ?? '')
    const view = name === 'inbox_view' ? ++viewsAsked : null
    const deliver = async () => {
      const data = await response
      queueMicrotask(() => host.dispatchEvent(new host.MessageEvent('message', { data })))
      await pause(0)
      if (name === 'inbox_press') pressesTaken++
      if (view !== null) latestViewTaken = view
    }
    if (isHolding && (name === 'inbox_press' || name === 'inbox_view')) held.push({ name, deliver })
    else void deliver()
  }
  const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
  const until = async (ready: () => boolean) => {
    const isPending = pendingCheck(ready)
    while (isPending()) await pause(25)
  }
  const document = host.document
  const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)
  const openRow = () => document.querySelector('.row.selected')
  const pressTitle = (title: string) => {
    const row = [...document.querySelectorAll('.row')].find(r => r.textContent?.includes(title))
    const line = row?.querySelector('button.line') as { click(): void } | null | undefined
    line!.click()
  }
  try {
    document.write(resource.contents[0]!.text)
    await until(() => /Check the build/.test(openRow()?.textContent ?? ''))
    await pause(PRESS_GUARD_MS + 50)
    button('Reply')!.click()
    const input = document.querySelector('textarea')!
    input.value = 'Waiting for access'
    input.dispatchEvent(new host.Event('input', { bubbles: true }))
    pressTitle('Check the build')
    assert.ok(document.querySelector('textarea') === null, 'the reply field is still drawn')
    assert.ok(openRow() === null, 'a row is open')
    await until(() => pressesTaken === 1)
    assert.ok(openRow() === null, 'a row opened after the answer')
    pressTitle('Check the build')
    await until(() => /Check the build/.test(openRow()?.textContent ?? ''))
    assert.ok(document.querySelector('textarea') === null, 'the reply field opened again')
    await pause(PRESS_GUARD_MS + 50)
    button('Reply')!.click()
    assert.equal(document.querySelector('textarea')?.value, 'Waiting for access')
    button('Cancel')!.click()

    await pause(PRESS_GUARD_MS + 50)
    isHolding = true
    pressTitle('Check the build')
    assert.ok(openRow() === null, 'a row is open')
    pressTitle('Tag the release')
    assert.match(openRow()?.textContent ?? '', /Tag the release/)
    await pause(PRESS_GUARD_MS + 50)
    await until(() => held.some(h => h.name === 'inbox_view'))
    pressTitle('Tag the release')
    assert.ok(openRow() === null, 'a row is open')
    assert.equal(held.filter(h => h.name === 'inbox_press').length, 2)
    isHolding = false
    for (const h of held.splice(0)) {
      let isTaken = false
      void h.deliver().then(() => (isTaken = true))
      await until(() => isTaken)
      assert.ok(openRow() === null, `a row opened after a held ${h.name} answer`)
    }
    const asked = viewsAsked
    await until(() => latestViewTaken > asked)
    assert.ok(openRow() === null, 'a row opened after the next poll')
  } finally {
    await host.happyDOM.close()
    await handle.settled()
  }
})

test('a click anywhere on an open row folds it, and one on its answers, its buttons, its reply field or a space between them does not', async () => {
  const question = {
    ...task().ledger.items[0]!,
    kind: 'question' as const,
    ask: 'Ship it today?',
    context: 'The build passed an hour ago.',
    options: ['Ship', 'Wait'],
  }
  const tab = await builtTab([question], {}, { isPressHeld: true })
  const host = tab.document.defaultView!
  const pause = () => new Promise<void>(resolve => setTimeout(resolve, PRESS_GUARD_MS + 50))
  const find = (selector: string) => {
    const found = tab.document.querySelector(selector)
    assert.ok(found !== null, `${selector} is drawn`)
    return found
  }
  const down = (selector: string) => find(selector).dispatchEvent(new host.Event('pointerdown', { bubbles: true }))
  const up = (selector: string) =>
    find(selector).dispatchEvent(new host.MouseEvent('click', { bubbles: true, detail: 1 }))
  const click = (selector: string) => {
    down(selector)
    up(selector)
  }
  const isOpen = () => tab.document.querySelector('.row.selected') !== null
  const reopen = async () => {
    click('.row button.line')
    assert.ok(isOpen(), 'a click on the folded row opens it')
    await pause()
  }
  try {
    await tab.until(isOpen)
    await pause()
    for (const whole of ['.row.selected', '.row.selected .context-line', '.row.selected button.line']) {
      click(whole)
      assert.ok(!isOpen(), `a click on ${whole} folds the row`)
      await reopen()
    }
    for (const kept of [
      '.row.selected .option-choice',
      '.row.selected .option-note, .row.selected .option-button',
      '.row.selected .actions',
    ]) {
      click(kept)
      assert.ok(isOpen(), `a click on ${kept} leaves the row open`)
    }
    const reply = [...tab.document.querySelectorAll('button')].find(b => b.textContent === 'Reply')
    assert.ok(reply !== undefined, 'Reply is drawn')
    reply.click()
    assert.ok(isOpen(), 'Reply leaves the row open')
    click('.row.selected textarea')
    assert.ok(isOpen(), 'a click in the field leaves the row open')
    down('.row.selected textarea')
    up('.row.selected .context-line')
    assert.ok(isOpen(), 'a drag out of the field leaves the row open')
    await pause()
    const sent = tab.heldPresses()
    click('.row.selected .option-button button')
    await tab.until(() => tab.heldPresses() === sent + 1)
    assert.match(find('.row.settled').textContent, /Ship it today\?·Ship/)
    tab.releasePresses()
  } finally {
    await tab.close()
  }
})
