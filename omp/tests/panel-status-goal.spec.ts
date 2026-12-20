import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { goalKeyPlan, statusKeyRows } from '../../core/view/status-keys'
import { countsText } from '../../core/view/status-folds'
import { sessionView } from '../../core/view/session-view'
import type { SessionStatus } from '../../types'
import { demoState } from '../src/demo'
import { drawPanel } from '../src/panel'
import type { PanelUi } from '../src/panel'
import { cursorOf, drawn, keyed, keys, NOW, onPage, screenOf, strip, style, text, withCursorOn } from './panel-harness'

const MIN = 60_000

const screenWith = (fields: Partial<SessionStatus>) => {
  const s = demoState(NOW)
  const overview = { ...s.ledger.overview!, askSubjects: {}, goal: null, milestones: [], serves: {}, ...fields }

  return screenOf({ view: sessionView({ ...s, ledger: { ...s.ledger, overview } }, NOW, SETTLED_MS, NO_HOLDS) })
}
const withGoal = () =>
  screenWith({
    goal: {
      text: 'Pilot ready to announce',
      setAt: NOW - 60 * MIN,
      metAt: null,
      was: null,
      isAwaitingMilestones: false,
      source: 'inferred',
    },
    milestones: [
      {
        id: 'm1',
        name: 'Fixes built',
        status: 'done',
        text: '',
        was: null,
        changedAt: NOW - 50 * MIN,
        closedAt: null,
      },
      {
        id: 'm2',
        name: 'Announced',
        status: 'queued',
        text: 'after deploy',
        was: null,
        changedAt: NOW - MIN,
        closedAt: null,
      },
    ],
    nextMilestoneId: 3,
    serves: { s5: 'm2' },
  })
const lineAt = (lines: string[], s: string) => lines.findIndex(l => l.includes(s))
const metGoal = (names: readonly string[] = ['Fixes built', 'Announced']) =>
  screenWith({
    goal: {
      text: 'Pilot ready to announce',
      setAt: NOW - 60 * MIN,
      metAt: NOW - MIN,
      was: null,
      isAwaitingMilestones: false,
      source: 'inferred',
    },
    milestones: names.map((name, n) => ({
      id: `m${n + 1}`,
      name,
      status: 'done' as const,
      text: '',
      was: null,
      changedAt: NOW - 50 * MIN,
      closedAt: null,
    })),
    nextMilestoneId: 3,
  })

test('a met goal hangs a green ✓ beside Goal met, starts its text at the text column, folds its milestones into a line that names them, which j selects and f opens to milestones that start at the text column, and draws the head in its own section, and Set a goal opens its field at the text column', () => {
  const screen = metGoal()
  const page = screen.view.statusPage
  const lines = text(screen, onPage, 60).split('\n')
  const heading = lines.find(l => l.includes('Goal met'))!
  expect(heading).toMatch(/^ ✓ Goal met ─+/)
  expect(drawn(screen, onPage, 60).find(l => strip(l).includes('Goal met'))).toContain(style.tone('done', '✓'))
  const textColumn = heading.indexOf('Goal met')
  expect(lines[lineAt(lines, 'Pilot ready to announce')]!.indexOf('Pilot')).toBe(textColumn)
  const fold = lines[lineAt(lines, 'Fixes built, Announced ›')]!
  expect(fold.indexOf('Fixes')).toBe(textColumn)
  expect(lineAt(lines, '✓ Fixes built')).toBe(-1)
  expect(lineAt(lines, 'Now:')).toBe(-1)
  expect(lineAt(lines, page.head!.title)).toBeGreaterThan(lineAt(lines, 'Fixes built, Announced'))

  const foldId = page.goal!.milestonesFold!.id
  const opened = keys(screen, onPage, 'j', 'f')
  expect(cursorOf(opened)).toBe(foldId)
  expect(opened.statusUnfolded).toContain(foldId)
  const shown = text(screen, opened, 60).split('\n')
  expect(shown[lineAt(shown, 'Fixes built, Announced')]).toContain('Announced v')
  expect(lineAt(shown, '✓ Fixes built')).toBeGreaterThan(lineAt(shown, 'Fixes built, Announced'))
  expect(shown[lineAt(shown, '✓ Fixes built')]?.indexOf('✓')).toBe(textColumn)
  expect(statusKeyRows(page, id => opened.statusUnfolded.includes(id)).map(t => t.id)[1]).toBe(foldId)

  const typing = text(screen, keys(screen, onPage, 's'), 60).split('\n')
  expect(typing[lineAt(typing, 'An outcome to work toward:')]!.indexOf('An outcome')).toBe(textColumn)
})

test("in a narrow panel, a met goal's folded milestones keep the chevron after the last name's last word, inside the edge", () => {
  const width = 22
  const lines = text(metGoal(['Fixes built', 'Announced to users']), onPage, width).split('\n')
  const chevronLine = lines[lineAt(lines, '›')]

  expect(chevronLine).toMatch(/ users ›$/)
  expect(chevronLine!.length).toBeLessThan(width)
})

test('Remove presses the goal by its key and selects the goal’s place, where Undo and Set a goal then show', () => {
  const removed = keyed(withGoal(), onPage, 'r', NOW)
  expect(removed.press).toEqual({ action: 'remove-goal', id: 'goal' })
  expect(removed.ui).toMatchObject({ statusSelection: 'goal', pageReveal: 'goal' })
})

test('a set goal draws Edit and Remove at the right end of its Goal heading row, then its text, the head as its Now line, and its milestones as a path, the next on the line under a done one folded to its name, with the work on the line after the milestone’s text joined to it by a connector', () => {
  const screen = withGoal()
  const page = screen.view.statusPage
  expect(goalKeyPlan(page).map(k => k.label)).toEqual(['Edit', 'Remove'])
  const lines = text(screen, onPage, 60).split('\n')
  const heading = lines.find(l => l.startsWith(' Goal ─'))!
  expect(heading).toMatch(/^ Goal ─+ ↵ Edit · r Remove $/)
  expect(heading.length).toBe(59)
  const order = [
    'Goal ─',
    'Pilot ready to announce',
    `Now: ${page.head!.description}`,
    '✓ Fixes built',
    '○ Announced',
    'after deploy',
    '◌ Glasses trial',
  ]
  const at = order.map(s => lineAt(lines, s))
  expect(at).toEqual([...at].sort((a, b) => a - b))
  expect(['✓ Fixes built', '○ Announced', '◌ Glasses trial'].map(s => lines[lineAt(lines, s) - 1])).toEqual([
    '',
    ' ✓ Fixes built',
    ' │ after deploy',
  ])
  expect(lines[lineAt(lines, '◌ Glasses trial')]).toMatch(/^ └─ ◌ Glasses trial/)
  expect(lines.slice(at[0]! + 1).some(l => l.includes('Edit'))).toBe(false)
  expect(lineAt(lines, page.head!.title)).toBe(-1)
})

test('e on the goal’s Edit opens the field with the goal in it in place of the goal’s text, leaving its heading as Goal, Enter sets what was typed, and Escape keeps the draft', () => {
  const screen = withGoal()
  const typing = keys(screen, onPage, 'e')
  expect(typing).toMatchObject({ typing: 'goal', drafts: { goal: { text: 'Pilot ready to announce' } } })
  const edited: PanelUi = keys(screen, typing, 'backspace', 'backspace', 'backspace', 'backspace', 'backspace')
  const lines = text(screen, edited).split('\n')
  expect(lines.some(l => l.includes('An outcome to work toward:'))).toBe(true)
  expect(lines.some(l => l.includes('Pilot ready to ann'))).toBe(true)
  expect(lines.some(l => l.includes('Edit'))).toBe(false)
  expect(lines.some(l => /^ Goal ─+$/.test(l))).toBe(true)
  expect(lines[lines.findIndex(l => l.includes('Pilot ready to ann')) + 1]).toMatch(/esc Cancel.*↵ Save/)
  expect(keyed(screen, edited, 'enter', NOW).press).toEqual({
    action: 'type',
    id: 'goal',
    text: 'Pilot ready to ann',
  })
  const cancelled = keyed(screen, edited, 'escape', NOW).ui
  expect(cancelled.typing).toBeNull()
  expect(cancelled.drafts.goal?.text).toBe('Pilot ready to ann')
  expect(text(screen, cancelled)).toContain('↵ Edit')
})

test('Set a goal is the only button on a page with no goal and no held subject, at the right end of the Goal heading row above the line that says no goal is set, and is selected ahead of the done fold: it is keyed, up and down still scroll, and s opens an empty goal field above the head', () => {
  const screen = screenWith({})
  expect(statusKeyRows(screen.view.statusPage).map(t => t.id)).toEqual(['goal', 's1', 's2', 'done'])
  const shown = text(screen, onPage).split('\n')
  expect(lineAt(shown, 'Goal ─')).toBe(lineAt(shown, '↵ Set a goal'))
  expect(lineAt(shown, '↵ Set a goal')).toBeLessThan(lineAt(shown, 'No goal yet.'))
  expect(lineAt(shown, 'No goal yet.')).toBeLessThan(lineAt(shown, screen.view.statusPage.head!.title))
  expect(keys(screen, onPage, 'down').pageTop).toBe(1)
  const typing = keys(screen, onPage, 's')
  expect(typing).toMatchObject({ typing: 'goal', drafts: { goal: { text: '' } } })
  const lines = text(screen, typing).split('\n')
  expect(lineAt(lines, 'An outcome to work toward:')).toBeLessThan(lineAt(lines, screen.view.statusPage.head!.title))
  expect(lines.some(l => /esc Cancel.*↵ Set\s*$/.test(l))).toBe(true)
})

test('with a goal set, subjects that serve none of its milestones draw under the Other work rule, and the seen open ones fold into a count by mark after the open rows, with the done ones in a done fold at the end', () => {
  const s = demoState(NOW)
  const serves = Object.fromEntries(s.ledger.overview!.subjects.map(x => [x.id, 'none']))
  const screen = screenWith({
    serves,
    goal: {
      text: 'Pilot ready to announce',
      setAt: NOW - 60 * MIN,
      metAt: null,
      was: null,
      isAwaitingMilestones: true,
      source: 'typed',
    },
  })
  const lines = text(screen, onPage, 60).split('\n')
  const rule = lines.find(l => l.includes('Other work'))!
  expect(rule).toMatch(/^ Other work ─{4,}$/)
  expect(rule.length).toBeLessThanOrEqual(60)
  const counts = screen.view.statusPage.rows.find(r => r.kind === 'counts')
  expect(lines.find(l => l.includes('1 waiting'))).toBe(
    `   ${counts?.kind === 'counts' ? countsText(counts.counts) : ''} ›`,
  )
  expect(lines.slice(lineAt(lines, '1 waiting') + 1, lineAt(lines, '1 waiting') + 3)).toEqual([
    ' ✓ Fade-out',
    '   dismissed glances fade',
  ])
  expect(lineAt(lines, '1 waiting')).toBeGreaterThan(lineAt(lines, 'Other work'))
  expect(lineAt(lines, '3 more done ›')).toBeGreaterThan(lineAt(lines, '✓ Fade-out'))
})

test('in a narrow panel, Other work’s counts and their chevron end a cell short of the edge, wrap at whole words and keep the chevron on the last', () => {
  const s = demoState(NOW)
  const serves = Object.fromEntries(s.ledger.overview!.subjects.map(x => [x.id, 'none']))
  const screen = screenWith({
    serves,
    goal: {
      text: 'Pilot ready to announce',
      setAt: NOW - 60 * MIN,
      metAt: null,
      was: null,
      isAwaitingMilestones: true,
      source: 'typed',
    },
  })
  const countsLinesAt = (width: number) => {
    const lines = text(screen, onPage, width).split('\n')

    return lines.slice(lineAt(lines, 'Other work') + 1, lineAt(lines, '✓ Fade-out'))
  }
  const widths = Array.from({ length: 30 }, (_, n) => 14 + n)

  expect(
    widths.flatMap(w =>
      countsLinesAt(w)
        .filter(l => l.length >= w)
        .map(l => `${w}: ${l}`),
    ),
  ).toEqual([])
  const countsBlockAt = (width: number) => {
    const lines = countsLinesAt(width)

    return lines.slice(lineAt(lines, 'Also open:')).map(l => l.trim())
  }
  for (const width of [14, 15, 16]) expect(countsBlockAt(width)).toEqual(['Also open:', '◌ 1', 'waiting ›'])
  expect(countsBlockAt(20)).toEqual(['Also open:', '◌ 1 waiting ›'])
})

test('in a short panel, after Remove its Set a goal shows, even from a page scrolled past it', () => {
  const removed = keyed(withGoal(), withCursorOn({ ...onPage, pageTop: 4 }, 'goal'), 'r', NOW).ui
  const lines = drawPanel(screenWith({}), removed, 60, NOW, style, 14).lines.map(strip)
  expect(lineAt(lines, 'Pilot ready to announce')).toBe(-1)
  expect(lineAt(lines, 'Set a goal')).toBeGreaterThan(-1)
})

test('in a narrow panel, the goal’s buttons wrap under its heading’s rule, at the right edge, with nothing cut', () => {
  const lines = text(withGoal(), onPage, 24).split('\n')
  const at = lineAt(lines, 'Goal ─')
  expect(lines[at]).toMatch(/^ Goal ─+$/)
  expect(lines[at + 1]).toMatch(/^ +↵ Edit · r Remove $/)
  expect(lines[at + 1]!.length).toBe(23)
})
