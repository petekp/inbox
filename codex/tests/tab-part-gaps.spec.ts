import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { h, render } from 'preact'
import { actionLines, rowKeyPlan } from '../../core/view/action-plan'
import { demoSession } from '../../core/view/demo'
import { CONTROL_GAP_PT, MARK_PT } from '../../core/view/layout'
import { connectorOf, isSteppedIn, partPairs, partPt, rowParts } from '../../core/view/row-parts'
import type { AnswersForm, RowPart } from '../../core/view/row-parts'
import type { RowView } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { baseIdOf, caseName, caseRow, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import { emptyState } from '../src/state'
import { viewOf } from '../src/core'
import type { TabView } from '../src/core'

const ANSWER_W = 60
const WIDE_ROOM = 1000
const NARROW_ROOM = 100
const TAB_CSS = new URL('../src/tab-css/', import.meta.url)
const OWN_SPACING = ['paddingBottom', 'marginTop', 'marginBottom'] as const
const CHILD_SPACING = ['gap', 'rowGap'] as const
const INNER_SPACING = ['marginTop', 'marginBottom'] as const

const isNone = (value: string) => value === '' || value === 'normal' || parseFloat(value) === 0

const nameOf = (el: HTMLElement) => el.dataset.part ?? (el.className || el.tagName)

function strays(part: HTMLElement): string[] {
  const out: string[] = []
  for (let at: HTMLElement | null = part; at; at = at.parentElement) {
    const style = getComputedStyle(at)
    const props = [
      ...OWN_SPACING,
      ...(at.dataset.part ? [] : (['paddingTop'] as const)),
      ...(at === part ? [] : CHILD_SPACING),
    ]
    for (const prop of props) if (!isNone(style[prop])) out.push(`${nameOf(at)} ${prop} ${style[prop]}`)
    if (at.classList.contains('panel')) break
  }
  for (const el of part.querySelectorAll<HTMLElement>('*')) {
    if (el.closest('[data-part]') !== part) continue
    const style = getComputedStyle(el)
    for (const prop of INNER_SPACING)
      if (!isNone(style[prop])) out.push(`${nameOf(part)} > ${nameOf(el)} ${prop} ${style[prop]}`)
  }

  return out
}

function leftOf(part: HTMLElement): number {
  let left = parseFloat(getComputedStyle(part).paddingLeft) || 0
  for (let at: HTMLElement | null = part; at && !at.classList.contains('panel'); at = at.parentElement)
    left += parseFloat(getComputedStyle(at).marginLeft) || 0

  return left
}

function answersOf(row: RowView, isWide: boolean): AnswersForm | null {
  const { options, answerRow, results } = rowKeyPlan(row, false)
  if (results.length > 0) return { is: 'side by side', hasReason: false }
  if (options.length === 0) return null
  if (answerRow && isWide) return { is: 'side by side', hasReason: answerRow.recLine !== null }

  return { is: 'stacked', hasNotes: options.map(o => o.note !== null) }
}

function lineCount(keys: number, more: number, isWide: boolean): number {
  const widths = (count: number) => Array.from({ length: count }, () => ANSWER_W)

  return actionLines(widths(keys), widths(more), {
    width: isWide ? WIDE_ROOM : NARROW_ROOM,
    gap: CONTROL_GAP_PT,
    separator: 0,
  }).lines.length
}

function expected(c: RowCase, row: RowView, hasCopy: boolean): string[] {
  const { options, results, keys, more } = rowKeyPlan(row, false)
  const connector = connectorOf(row.type, options.length + results.length)
  const linesOf = (part: RowPart): number => {
    if (connector === 'results' && part === 'answers') return lineCount(results.length, 0, c.isWide)
    if (connector !== null && part === 'buttons') return lineCount(keys.length, more.length, c.isWide)

    return 1
  }
  const parts = rowParts(row, {
    answers: answersOf(row, c.isWide),
    hasTitleStatus: false,
    hasStatus: c.feedback === 'above',
    hasButtons: true,
    isTyping: c.typing,
    hasResult: c.feedback === 'under',
    hasCopy,
  }).flatMap(part => Array.from({ length: linesOf(part) }, () => part))

  return partPairs(parts).map(
    ([above, below]) => `${below} ${partPt(above, below)}px, ${isSteppedIn(below, connector) ? MARK_PT : 0} in`,
  )
}

test('the Codex tab pads each part of an open question, task and finding partGap under the part above and at its level, with no other space on the way to its panel, wide and narrow, with and without the copy box', async () => {
  const window = new Window()
  const css = readdirSync(TAB_CSS)
    .filter(file => file.endsWith('.css'))
    .map(file => readFileSync(new URL(file, TAB_CSS), 'utf8'))
  window.document.head.innerHTML = `<style>${css.join('\n')}</style>`
  window.document.body.innerHTML = '<div id="app"></div>'
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  Object.defineProperty(media, 'matches', { get: () => true })
  let room = WIDE_ROOM
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => room, configurable: true })
  window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, ANSWER_W, 20)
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
    const { tabState, copies, root } = await import('../src/tab-state')
    const { stepLists } = await import('../src/tab-list')
    const { NeedsYou, Findings } = await import('../src/tab-groups')
    const { settleConnectors } = await import('../src/tab-ask-tree')
    const now = Date.now()
    const demo = sessionView(demoSession(now, 'Codex'), now, SETTLED_MS)
    const bases = [...demo.needsYou.questions, ...demo.needsYou.tasks, ...demo.findings.rows]
    const base: TabView = {
      ...viewOf(emptyState('parts'), now),
      thread: 'parts',
      devPage: '',
      isFetchingPrs: false,
      isGhMissing: false,
    }
    const drawn = (c: RowCase, row: RowView, hasCopy: boolean) => {
      const view: TabView =
        c.kind === 'finding'
          ? { ...base, findings: { ...base.findings, rows: [row] } }
          : {
              ...base,
              needsYou: { ...base.needsYou, count: 1, [c.kind === 'question' ? 'questions' : 'tasks']: [row] },
            }
      const tab = c.kind === 'finding' ? 'findings' : 'needsYou'
      room = c.isWide ? WIDE_ROOM : NARROW_ROOM
      tabState.view = view
      tabState.serverView = view
      tabState.ui = {
        ...tabState.ui,
        tab,
        typing: c.typing ? row.id : null,
        selection: { ...tabState.ui.selection, [tab]: { id: row.id, index: 0, guard: null } },
        errors: c.feedback === 'above' ? { [row.id]: { text: 'Could not send.', at: Date.now() } } : {},
      }
      copies.clear()
      if (hasCopy) copies.set(row.id, { name: 'the reply', text: 'Keep it' })
      const draw = () => {
        const { lists } = stepLists(view)
        render(h(tab === 'findings' ? Findings : NeedsYou, { v: view, lists, now }), root)
      }
      draw()
      if (settleConnectors(root)) draw()

      return [...root.querySelectorAll<HTMLElement>('.panel [data-part]')].flatMap(el => [
        `${el.dataset.part} ${getComputedStyle(el).paddingTop}, ${leftOf(el)} in`,
        ...strays(el),
      ])
    }
    const cases = rowCases().flatMap(c =>
      [false, true].map(hasCopy => ({
        c,
        hasCopy,
        row: caseRow(
          c,
          bases.find(r => r.id === baseIdOf(c))!,
          now,
        ),
      })),
    )
    const nameOf = (c: RowCase, hasCopy: boolean) => `${caseName(c)}${hasCopy ? ', copy' : ''}`

    assert.deepEqual(
      cases.map(({ c, hasCopy, row }) => ({ name: nameOf(c, hasCopy), parts: drawn(c, row, hasCopy) })),
      cases.map(({ c, hasCopy, row }) => ({ name: nameOf(c, hasCopy), parts: expected(c, row, hasCopy) })),
    )
  } finally {
    for (const [key, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
  }
})
