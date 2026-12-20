import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { h, render } from 'preact'

const TAB_CSS = new URL('../src/tab-css/', import.meta.url)
const COLUMN_W = 100
const CHAR_W = 8

function installPage() {
  const window = new Window()
  const style = window.document.createElement('style')
  style.textContent = readdirSync(TAB_CSS)
    .map(file => readFileSync(new URL(file, TAB_CSS), 'utf8'))
    .join('\n')
  window.document.head.appendChild(style)
  window.document.body.innerHTML = '<main class="status-page"><div class="content" id="app"></div></main>'
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => COLUMN_W, configurable: true })
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({ font: '', measureText: (text: string) => ({ width: text.length * CHAR_W }) }),
    configurable: true,
  })
  const globals = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    getComputedStyle: window.getComputedStyle.bind(window),
  }
  const previous = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })
  const app = document.getElementById('app')
  if (!app) throw new Error('The test page has no #app')

  return {
    app,
    restore: () => {
      for (const [key, d] of previous)
        if (d) Object.defineProperty(globalThis, key, d)
        else delete (globalThis as Record<string, unknown>)[key]
    },
  }
}

const lastWordOf = (app: HTMLElement) => {
  const last = app.querySelector<HTMLElement>('.last')
  if (!last) throw new Error('The name line has no last word')
  return last
}

test('a Status name whose one word is wider than the column may wrap, and a word that fits stays with its stall word', async () => {
  const { app, restore } = installPage()
  try {
    const { NameLine } = await import('../src/tab-status-name')
    const stall = { text: 'stalled', tone: 'muted' as const }

    render(h(NameLine, { name: 'Internationalization', stall }), app)
    const wide = lastWordOf(app)
    assert.equal(wide.textContent, 'Internationalization')
    assert.equal(getComputedStyle(wide).whiteSpace, 'normal')

    render(null, app)
    render(h(NameLine, { name: 'Fix the build', stall }), app)
    const fits = lastWordOf(app)
    assert.equal(fits.textContent, 'build')
    assert.equal(getComputedStyle(fits).whiteSpace, 'nowrap')
  } finally {
    restore()
  }
})

test('a Codex button keeps room for its longest word, and its label can still break a word wider than the column', async () => {
  const { app, restore } = installPage()
  try {
    const { ActionButton } = await import('../src/row-actions')

    render(
      h(ActionButton, {
        action: { label: 'View question', emphasis: 'normal', run: () => {} },
        isBlocked: () => false,
      }),
      app,
    )
    const button = app.querySelector<HTMLElement>('button.key')
    const label = button?.querySelector<HTMLElement>('.key-label')
    if (!button || !label) throw new Error('The button or its label is missing')
    assert.equal(label.textContent, 'View question')
    assert.equal(getComputedStyle(button).overflowWrap, 'break-word')
    assert.equal(getComputedStyle(app).overflowWrap, 'break-word')
    assert.equal(getComputedStyle(label).minWidth, '0')
  } finally {
    restore()
  }
})

const FITTED_BOXES = `
  <div class="notice"></div>
  <div class="banner banner-ask"><div class="banner-text"></div></div>
  <div class="body"><div class="tree"><p class="option-choice"><span class="option-note"></span></p></div></div>
  <div class="pr-head"></div>
  <div class="settled-line"></div>
  <button class="link"></button>
  <div class="field-keys"></div>
  <main class="status-page">
    <div class="status-head"></div>
    <div class="goal-heading"><span class="goal-actions"></span></div>
    <button class="milestone-fold"><span class="faint"></span></button>
  </main>
`

test('each Codex box keeps whole words, and one that sizes to its content stays within its column', () => {
  const { app, restore } = installPage()
  try {
    app.innerHTML = FITTED_BOXES
    const styleOf = (selector: string) => {
      const el = app.querySelector(selector)
      if (!el) throw new Error(`The test page has no ${selector}`)
      return getComputedStyle(el)
    }

    for (const selector of ['.notice', '.banner', '.body', '.pr-head', '.settled-line', '.status-head'])
      assert.equal(styleOf(selector).overflowWrap, 'break-word', selector)
    for (const selector of ['.banner-text', '.option-note', '.milestone-fold'])
      assert.equal(styleOf(selector).maxWidth, '100%', selector)
    assert.match(styleOf('.link').maxWidth, /^calc\(100% \+ 2 \* /)
    assert.equal(styleOf('.milestone-fold > span').minWidth, '0')
    assert.equal(styleOf('.field-keys').flexWrap, 'wrap')
    assert.equal(styleOf('.goal-actions').flexWrap, 'wrap')
  } finally {
    restore()
  }
})
