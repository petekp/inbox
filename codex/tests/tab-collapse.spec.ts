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
    const args = request.params?.arguments as { press?: { action?: string } } | undefined
    const isWordsSave = args?.press?.action === 'keep-typed'
    const name = isWordsSave ? 'keep-typed' : String(request.params?.name ?? '')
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
    assert.equal(held.filter(h => h.name === 'inbox_press').length, 1)
    isHolding = false
    for (const h of held.splice(0)) {
      let isTaken = false
      void h.deliver().then(() => (isTaken = true))
      await until(() => isTaken)
      assert.ok(openRow() === null, `a row opened after a held ${h.name} answer`)
    }
    await until(() => pressesTaken === 4)
    assert.ok(openRow() === null, 'a row opened after the second save')
    const asked = viewsAsked
    await until(() => latestViewTaken > asked)
    assert.ok(openRow() === null, 'a row opened after the next poll')
  } finally {
    await host.happyDOM.close()
    await handle.settled()
  }
})

test('a click anywhere on an open row folds it, except on or just beside a button or its reply field, and a second click of a double-click does nothing', async () => {
  const [first] = task().ledger.items
  assert.ok(first !== undefined, 'the fixture has a task')
  const question = {
    ...first,
    kind: 'question' as const,
    ask: 'Ship it today?',
    context: 'The build passed an hour ago.',
    options: ['Ship', 'Wait'],
    helps: [{ kind: 'terminal' as const, command: 'npm login', name: 'npm login' }],
  }
  const tab = await builtTab([question], {}, { isPressHeld: true })
  const host = tab.document.defaultView
  assert.ok(host !== null, 'the tab has a window')
  const find = (selector: string) => {
    const found = tab.document.querySelector(selector)
    assert.ok(found !== null, `${selector} is drawn`)
    return found
  }
  type At = { clientX?: number; clientY?: number; detail?: number }
  const down = (selector: string, at: At = {}) =>
    find(selector).dispatchEvent(new host.MouseEvent('pointerdown', { bubbles: true, ...at }))
  const up = (selector: string, at: At = {}) =>
    find(selector).dispatchEvent(new host.MouseEvent('click', { bubbles: true, detail: 1, ...at }))
  const click = (selector: string, at: At = {}) => {
    down(selector, at)
    up(selector, at)
  }
  const place = (selector: string) => {
    find(selector).getBoundingClientRect = () => new host.DOMRect(100, 100, 80, 28)
  }
  const isOpen = () => tab.document.querySelector('.row.selected') !== null
  const reopen = () => {
    click('.row button.line')
    assert.ok(isOpen(), 'a click on the folded row opens it')
  }
  const answer = '.row.selected .option-button button'
  const isAnswered = () => tab.document.querySelector('.row.settled') !== null
  try {
    await tab.until(isOpen)
    for (const whole of ['.row.selected', '.row.selected .context-line', '.row.selected button.line']) {
      click(whole)
      assert.ok(!isOpen(), `a click on ${whole} folds the row`)
      reopen()
    }
    place('.row.selected .option-button button')
    for (const [x, y, where] of [
      [182, 114, 'just right of an answer'],
      [140, 95, 'just above an answer'],
    ] as const) {
      click('.row.selected .option-choice', { clientX: x, clientY: y })
      assert.ok(isOpen(), `a click ${where} leaves the row open`)
    }
    click('.row.selected .option-choice', { clientX: 300, clientY: 114 })
    assert.ok(!isOpen(), 'a click on the blank space beside an answer folds the row')
    reopen()
    click('.row button.line', { detail: 2 })
    assert.ok(isOpen(), 'the second click of a double-click does not fold an open row')
    click('.row.selected button.line')
    assert.ok(!isOpen(), 'a single click folds it')
    click('.row button.line', { detail: 2 })
    assert.ok(!isOpen(), 'the second click of a double-click does not open a row')
    reopen()
    click(answer, { detail: 2 })
    assert.ok(isOpen() && !isAnswered(), 'the second click of a double-click presses no button')
    const copy = [...tab.document.querySelectorAll('button')].find(b => b.textContent === 'Copy npm login')
    assert.ok(copy !== undefined, 'the copy button is drawn')
    const beforeCopy = tab.heldPresses()
    copy.click()
    await tab.until(() => tab.heldPresses() === beforeCopy + 1)
    await tab.until(() => {
      tab.releasePresses()
      return tab.document.querySelector('.copy-box') !== null
    })
    click('.row.selected .copy-box .muted')
    assert.ok(isOpen(), 'a click on the label of the box with the text to copy leaves the row open')
    const reply = [...tab.document.querySelectorAll('button')].find(b => b.textContent === 'Reply')
    assert.ok(reply !== undefined, 'Reply is drawn')
    reply.click()
    assert.ok(isOpen(), 'Reply leaves the row open')
    click('.row.selected textarea')
    assert.ok(isOpen(), 'a click in the field leaves the row open')
    down('.row.selected textarea')
    up('.row.selected .context-line')
    assert.ok(isOpen(), 'a drag out of the field leaves the row open')
    click(answer)
    await tab.until(() => tab.heldActions().includes('answer'))
    assert.match(find('.row.settled').textContent, /Ship it today\?·Sending: Ship/)
    tab.releasePresses()
  } finally {
    await tab.close()
  }
})

test('a row folded and opened again stays open with its box when the server takes the newest press first', async () => {
  const [first] = task().ledger.items
  assert.ok(first !== undefined, 'the fixture has a task')
  const item = { ...first, helps: [{ kind: 'terminal' as const, command: 'npm login', name: 'npm login' }] }
  const tab = await builtTab([item], {}, { isPressHeld: true })
  const line = () => {
    const found = tab.document.querySelector('.row button.line') as { click(): void } | null
    assert.ok(found !== null, 'the row is drawn')
    return found
  }
  const isOpen = () => tab.document.querySelector('.row.selected') !== null
  try {
    await tab.until(isOpen)
    line().click()
    line().click()
    const copy = [...tab.document.querySelectorAll('button')].find(b => b.textContent === 'Copy npm login')
    assert.ok(copy !== undefined, 'the copy button is drawn')
    copy.click()
    await tab.until(() => tab.heldPresses() > 0)
    let answered = 0
    while (tab.heldPresses() > 0) {
      tab.releaseNewestPress()
      answered++
      await tab.until(() => tab.answeredPresses() === answered)
    }
    const views = tab.answeredViews()
    await tab.until(() => tab.answeredViews() > views + 1)
    assert.ok(isOpen(), 'the row folded by itself')
    assert.ok(tab.document.querySelector('.copy-box') !== null, 'the box with the text to copy is gone')
  } finally {
    await tab.close()
  }
})
