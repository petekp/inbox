import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { h, render } from 'preact'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { emptyState } from '../src/state'
import { viewOf } from '../src/core'
import type { TabView } from '../src/core'

const TAB_CSS = new URL('../src/tab-css/', import.meta.url)
const OLDER = 'Older PRs from before this session are not listed.'

test('the Codex PRs tab starts the older PRs line at the text column of No open PRs', async () => {
  const window = new Window()
  const css = readdirSync(TAB_CSS)
    .filter(file => file.endsWith('.css'))
    .map(file => readFileSync(new URL(file, TAB_CSS), 'utf8'))
  window.document.head.innerHTML = `<style>${css.join('\n')}</style>`
  window.document.body.innerHTML = '<div id="app"></div>'
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  Object.defineProperty(media, 'matches', { get: () => true })
  const globals = {
    window,
    document: window.document,
    Event: window.Event,
    parent: window.parent,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    KeyboardEvent: window.KeyboardEvent,
    ResizeObserver: window.ResizeObserver,
    sessionStorage: window.sessionStorage,
    matchMedia: () => media,
    getComputedStyle: window.getComputedStyle.bind(window),
    DEMO_BUTTON: false,
    DEMO_RECORDING: false,
  }
  const previous = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })
  try {
    const { applyPageVariables } = await import('../src/tab-page-variables')
    applyPageVariables()
    const { tabState, root } = await import('../src/tab-state')
    const { stepLists } = await import('../src/tab-list')
    const { Prs } = await import('../src/tab-prs')
    const now = Date.now()
    const demo = sessionView(demoSession(now, 'Codex'), now, SETTLED_MS)
    const view: TabView = {
      ...viewOf(emptyState('parts'), now),
      prs: { ...demo.prs, drawn: [], olderText: OLDER },
      thread: 'parts',
      devPage: '',
      isFetchingPrs: false,
      isGhMissing: false,
    }
    tabState.view = view
    tabState.serverView = view
    tabState.ui = { ...tabState.ui, tab: 'prs', unfolded: ['pr'] }
    const draw = () => {
      const { prs, folds } = stepLists(view)
      if (!prs) throw new Error('the PRs tab drew no PRs')
      const fold = folds.pr
      if (!fold) throw new Error('the PRs tab drew no Closed fold')
      render(h(Prs, { v: view, prs, fold, now }), root)
    }
    draw()
    draw()
    const textX = (selector: string) => {
      const el = root.querySelector<HTMLElement>(selector)
      if (!el) throw new Error(`nothing matches ${selector}`)
      return getComputedStyle(el).paddingLeft
    }
    const older = Array.from(root.querySelectorAll<HTMLElement>('.group-title')).find(el => el.textContent === OLDER)
    if (!older) throw new Error('the older PRs line is not drawn')

    assert.equal(getComputedStyle(older).paddingLeft, textX('.group-empty'))
  } finally {
    for (const [key, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
  }
})
