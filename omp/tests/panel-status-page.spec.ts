import { expect, test } from 'bun:test'

import { parseStatus } from '../../core/domain/status'
import { applyStatus } from '../../core/domain/status-ops'
import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import { EMPTY_STATUS_TEXT } from '../../core/view/empty-tab'
import { sessionView } from '../../core/view/session-view'
import { cellWidth } from '../../core/domain/text'
import { PAGE_MARK_AT, PAGE_TEXT_AT, pageStep } from '../src/panel-page'
import { STATUS_STEP_CELLS } from '../../core/view/layout'
import { render } from '../src/panel'
import type { Style } from '../src/panel'
import { demoState } from '../src/demo'
import { emptyState } from '../src/state'
import { drawn, ESC, labelOf, NOW, onPage, screenOf, strip, style, text } from './panel-harness'

const toneNamed: Style = { ...style, tone: (name, s) => `<${name}>${s}</${name}>` }

function noGoalScreen() {
  const state = demoState(NOW)
  const o = state.ledger.overview!
  state.ledger = { ...state.ledger, overview: { ...o, goal: null, milestones: [], serves: {} } }
  return screenOf({ view: sessionView(state, NOW, SETTLED_MS, NO_HOLDS) })
}

function trialChangedScreen() {
  const state = demoState(NOW)
  const o = state.ledger.overview!
  const subjects = o.subjects.map(x => (x.name === 'Glasses trial' ? { ...x, changedAt: NOW - 60_000 } : x))
  state.ledger = { ...state.ledger, overview: { ...o, subjects } }
  return screenOf({ view: sessionView(state, NOW, SETTLED_MS, NO_HOLDS) })
}

test('the Status page shows the head’s title and description, then its rows in order, each subject’s marks at the left edge, where it stands under its name and its Prev line under that', () => {
  const screen = noGoalScreen()
  const page = screen.view.statusPage
  const lines = text(screen, onPage).split('\n')
  const at = (s: string) => lines.findIndex(l => l.includes(s))
  const order = [
    page.head!.title,
    page.head!.description!,
    ...page.rows.filter(r => !(r.kind === 'part' && r.isTitle)).map(labelOf),
  ].map(at)
  expect(order.every(n => n >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  const headAt = lines[at(page.head!.title)]!.search(/\S/)
  expect(headAt).toBe(PAGE_MARK_AT)
  expect(lines[at(page.head!.description!)]!.search(/\S/)).toBe(PAGE_MARK_AT)
  const subjects = page.rows.flatMap(r => (r.kind === 'subject' ? [r] : []))
  for (const row of subjects) expect(lines[at(row.name)]!.search(/\S/)).toBe(PAGE_MARK_AT)
  const withWas = subjects.filter(r => r.was !== null && r.text !== null)
  expect(withWas.length).toBeGreaterThan(0)
  for (const row of withWas) {
    const first = at(row.name) + 1
    expect(lines[first]).toContain(row.text!)
    expect(lines[first + 1]).toContain(`Prev: ${row.was}`)
  }
})

test('on the Status page, the rows under a subject hang from its mark, ├─ for each and └─ for the last, and the line runs beside each wrapped line', () => {
  const lines = text(screenOf(), onPage, 28).split('\n')
  const at = (s: string) => lines.findIndex(l => l.includes(s))
  const [subject, link, first, mid, last, next] = [
    at('Dismiss gesture'),
    at('#31 Add'),
    at('Review the'),
    at('Tune how hard'),
    at('Time the'),
    at('Beta build'),
  ]
  const col = lines[subject]!.indexOf('Dismiss gesture') - 2
  const glyphs = (from: number, to: number) => lines.slice(from, to).map(l => l.slice(col, col + 2))

  expect(subject).toBeLessThan(link)
  expect(glyphs(subject + 1, link).every(g => g.startsWith('│'))).toBe(true)
  expect(glyphs(link, first)).toEqual(['├─', ...Array<string>(first - link - 1).fill('│ ')])
  expect(glyphs(first, mid)).toEqual(['├─', ...Array<string>(mid - first - 1).fill('│ ')])
  expect(glyphs(mid, last)).toEqual(['├─', ...Array<string>(last - mid - 1).fill('│ ')])
  expect(last - mid).toBeGreaterThan(1)
  expect(glyphs(last, next).map(g => g.trim())).toEqual(['└─', ...Array<string>(next - last - 1).fill('')])
})

test('on the Status page, a blocked delegate, running work and work waiting on someone else show no stall word, at every width', () => {
  const wide = text(trialChangedScreen(), onPage, 80).split('\n')
  expect(wide.some(l => l.includes('◆') && l.includes('Tune how hard a pinch must be') && !l.includes(' · '))).toBe(
    true,
  )
  expect(wide.some(l => l.includes('Time the fade-out') && !l.includes(' · '))).toBe(true)
  expect(wide.some(l => l.includes('Search the pairing errors') && !l.includes(' · '))).toBe(true)
  expect(wide.some(l => l.includes('Glasses trial') && !l.includes(' · '))).toBe(true)

  for (const width of [26, 28, 30, 34, 40, 50]) {
    const lines = text(trialChangedScreen(), onPage, width).split('\n')
    expect(lines.some(l => l.includes('· waiting'))).toBe(false)
  }
})

test('on the Status page, the list after the goal’s milestones starts with Other work’s labelled rule, and no bare rule falls between rows', () => {
  const bareRules = (screen: ReturnType<typeof screenOf>) => {
    const rule = new RegExp(`^ {${PAGE_TEXT_AT}}─+$`)

    return text(screen, onPage, 40)
      .split('\n')
      .filter(l => rule.test(l))
  }
  const screen = screenOf()

  expect(screen.view.statusPage.rows[0]!.kind).toBe('part')
  expect(bareRules(screen)).toEqual([])
  expect(bareRules(noGoalScreen())).toEqual([])
})

test('on the Status page, a subject’s name stays plain, and where it stands goes dim under it, wrapped to three lines and cut with an ellipsis past them', () => {
  const name = 'Help text for every greeting command'
  const where = 'being written with examples, defaults, descriptions, environment variables, configuration precedence'
  const state = emptyState('s1')
  state.ledger = {
    ...state.ledger,
    overview: applyStatus(null, parseStatus(`NEW: working | ${name} | ${where}`)!, NOW, new Set()),
  }
  const screen = screenOf({ view: sessionView(state, NOW, SETTLED_MS, NO_HOLDS) })
  const raw = drawn(screen, onPage, 34)
  const first = raw.findIndex(l => strip(l).includes('Help text'))
  const subject = raw.slice(first, first + 2 + STATUS_TEXT_LINES + 1).map(strip)

  expect(subject.slice(0, 3)).toEqual([
    ' ◐ Help text for every greeting',
    '   command',
    '   being written with examples,',
  ])
  expect(subject[1 + STATUS_TEXT_LINES]).toMatch(/…$/)
  expect(subject[2 + STATUS_TEXT_LINES]?.trim() ?? '').not.toMatch(/^[a-z]/)
  expect(raw[first + 1]).not.toContain(ESC)
  expect(raw[first + 2]).toContain(`${ESC}2mbeing`)
  const wide = text(screen, onPage, 200).split('\n')
  expect(wide[wide.findIndex(l => l.includes(name)) + 1]?.trim()).toBe(where)
})

test('each subject’s mark takes its tone, and a mark with no tone is muted', () => {
  const screen = trialChangedScreen()
  const page = screen.view.statusPage
  const drawnRows = [...page.rows, ...(page.goal?.milestones ?? []).flatMap(m => m.rows)]
  const subjects = drawnRows.flatMap(r => (r.kind === 'subject' ? [r] : []))
  const lines = render(screen, onPage, 200, NOW, toneNamed)
  const lineOf = (s: string) => lines.find(l => l.includes(s))!
  for (const row of subjects.filter(r => r.tone !== null && !r.isRunning))
    expect(lineOf(row.name)).toContain(`<${row.tone}>${row.mark}</${row.tone}> `)
  const running = subjects.find(r => r.tone === 'working' && r.isRunning)!
  expect(lineOf(running.name)).toContain('<working>')
  const muted = subjects.find(r => r.tone === null && !r.isRunning)!
  expect(lineOf(muted.name)).toContain(`${ESC}2m${muted.mark}${ESC}22m `)
})

test('a Status page with nothing yet reads its empty text', () => {
  const screen = screenOf({ view: sessionView(emptyState('s1'), NOW, SETTLED_MS, NO_HOLDS) })
  expect(screen.view.statusPage.isEmpty).toBe(true)
  expect(text(screen, onPage)).toContain(EMPTY_STATUS_TEXT.title)
  expect(text(screen, onPage)).toContain(EMPTY_STATUS_TEXT.hint)
})

test('no line on the Status page is wider than the panel', () => {
  const screen = screenOf()
  for (const width of [30, 50, 60, 80, 120])
    for (const line of drawn(screen, onPage, width)) expect(cellWidth(strip(line))).toBeLessThanOrEqual(width)
})

test('on the Status page, the ask that holds up a subject hangs under its description with the ask’s mark, and the subject has no stall word', () => {
  const screen = noGoalScreen()
  const rows = screen.view.statusPage.rows
  const held = rows.flatMap((r, n) => {
    const ask = rows[n + 1]
    return r.kind === 'subject' && r.text && ask?.kind === 'ask' ? [{ row: r, ask }] : []
  })
  expect(held.length).toBeGreaterThan(0)
  const lines = text(screen, onPage).split('\n')
  const at = (s: string) => lines.findIndex(l => l.includes(s))
  for (const { row, ask } of held) {
    expect(at(ask.text)).toBeGreaterThan(at(row.text!))
    expect(lines[at(ask.text)]).toContain(`${ask.mark} ${ask.text}`)
    expect(row.stall).toBeNull()
  }
})

test('on the Status page, an idle subject’s stall word stays whole and no line runs past the panel, at narrow widths, and a number keeps its unit on its line', () => {
  const state = emptyState('s1')
  const days = 3 * 24 * 60 * 60_000
  state.ledger = {
    ...state.ledger,
    overview: applyStatus(
      null,
      parseStatus('NEW: working | Keep note search under 100 ms | queue built')!,
      NOW - days,
      new Set(),
    ),
  }
  const screen = screenOf({ view: sessionView(state, NOW, SETTLED_MS, NO_HOLDS) })

  for (const width of [16, 20, 26, 27, 28, 60]) {
    const lines = text(screen, onPage, width).split('\n')
    expect(lines.filter(l => l.includes('idle 3d')).length).toBe(1)
    const nameLines = lines.findIndex(l => l.includes('idle 3d')) - lines.findIndex(l => l.includes('Keep')) + 1
    expect(nameLines).toBeLessThanOrEqual(STATUS_TEXT_LINES)
    expect(lines.every(l => cellWidth(l) <= width)).toBe(true)
    expect(lines.some(l => /\b100$/.test(l))).toBe(false)
  }
})

test('in a narrow panel, a nested Status row wraps its text inside the edge', () => {
  const width = 16
  const lines = text(screenOf(), onPage, width).split('\n')
  const at = lines.findIndex(l => l.includes('Revi'))

  expect(at).toBeGreaterThan(-1)
  expect(lines.slice(at, at + 3).every(l => l.length < width)).toBe(true)
})

test('the omp panel takes the full step while its deepest row keeps a long word, then the narrow step, two cells sooner under a met goal', () => {
  const { full, narrow } = STATUS_STEP_CELLS

  expect([21, 20, 19, 18].map(w => pageStep(w))).toEqual([full, full, narrow, narrow])
  expect([23, 22, 21, 20].map(w => pageStep(w, true))).toEqual([full, full, narrow, narrow])
})

test('in a panel too narrow for the full step, a child steps in two cells with its mark after its arm, and keeps whole words', () => {
  const lines = text(screenOf(), onPage, 19).split('\n')
  const at = lines.findIndex(l => l.includes('Review the'))

  expect(lines[at]).toContain('├─◎ Review the')
  expect(lines[at + 1]).toMatch(/│   gesture$/)
  expect(lines[at + 2]).toMatch(/│   code$/)
})
