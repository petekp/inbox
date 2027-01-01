import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { goalKeyPlan, GOAL_FIELD } from '../../core/view/status-keys'
import { stepsKeyRows } from '../../core/view/steps-keys'
import { sessionView } from '../../core/view/session-view'
import type { SessionStatus } from '../../types'
import { demoState } from '../src/demo'
import { drawPanel } from '../src/panel'
import type { PanelUi } from '../src/panel'
import { drawn, keyed, keys, NOW, onPage, screenOf, strip, style, text, withCursorOn } from './panel-harness'

const MIN = 60_000

const screenWith = (fields: Partial<SessionStatus>) => {
  const s = demoState(NOW)
  const overview = {
    ...s.ledger.overview!,
    askSubjects: {},
    goal: null,
    milestones: [],
    serves: {},
    suggestions: [],
    ...fields,
  }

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

test('a met goal hangs a green ✓ beside Goal met, starts its text and the headings below at the text column, and Set a goal opens its field there', () => {
  const screen = metGoal()
  const lines = text(screen, onPage, 60).split('\n')
  const heading = lines[lineAt(lines, 'Goal met')] ?? ''
  expect(heading).toMatch(/^ ✓ Goal met ─+/)
  expect(drawn(screen, onPage, 60).find(l => strip(l).includes('Goal met'))).toContain(style.tone('done', '✓'))
  const textColumn = heading.indexOf('Goal met')
  expect(lines[lineAt(lines, 'Pilot ready to announce')]?.indexOf('Pilot')).toBe(textColumn)
  const underWay = lines[lineAt(lines, 'Under way')] ?? ''
  expect(underWay.indexOf('Under way')).toBe(textColumn)
  expect(underWay).toMatch(/─$/)
  expect(underWay.length).toBe(59)

  const typing = text(screen, keys(screen, withCursorOn(onPage, 'goal'), 's'), 60).split('\n')
  expect(typing[lineAt(typing, GOAL_FIELD.placeholder)]?.indexOf('What should')).toBe(textColumn)
})

test('Open stands under a met goal that made something, o presses it, and a goal that made nothing has none', () => {
  const overview = metGoal().view
  const result = { open: 'http://localhost:5173/?scene=paint', picture: null, at: NOW - 2 * MIN }
  const screen = screenWith({
    goal: {
      text: 'Pilot ready to announce',
      setAt: NOW - 60 * MIN,
      metAt: NOW - MIN,
      was: null,
      isAwaitingMilestones: false,
      source: 'inferred',
      result,
    },
  })
  const lines = text(screen, onPage, 60).split('\n')
  const openAt = lines.findIndex(l => /\bOpen$/.test(l.trimEnd()))
  expect(openAt).toBeGreaterThan(lineAt(lines, 'Pilot ready to announce'))
  expect(keyed(screen, withCursorOn(onPage, 'goal-result'), 'o', NOW).press).toEqual({
    action: 'open-result',
    id: 'goal-result',
  })
  expect(overview.statusPage.goal?.result ?? null).toBeNull()
  expect(text(metGoal(), onPage, 60)).not.toMatch(/\bOpen\s*$/m)
})

test('a set goal draws Edit and Remove at the right end of its heading row', () => {
  const screen = withGoal()
  expect(goalKeyPlan(screen.view.statusPage).map(k => k.label)).toEqual(['Edit', 'Remove'])
  const heading = text(screen, onPage, 60)
    .split('\n')
    .find(l => l.startsWith(' Goal ─'))
  expect(heading).toMatch(/^ Goal ─+ (↵ )?Edit · (r )?Remove $/)
  expect(heading?.length).toBe(59)
})

test('Remove presses the goal by its key and selects the goal’s place, where Undo and Set a goal then show', () => {
  const removed = keyed(withGoal(), withCursorOn(onPage, 'goal'), 'r', NOW)

  expect(removed.press).toEqual({ action: 'remove-goal', id: 'goal' })
  expect(removed.ui).toMatchObject({ statusSelection: 'goal', pageReveal: 'goal' })
})

test('e on the goal’s Edit opens the field with the goal in it in place of the goal’s text and its bar, leaving its heading as Goal, Enter sets what was typed, and Escape keeps the draft', () => {
  const screen = withGoal()
  const hasBar = (ui: PanelUi) =>
    text(screen, ui)
      .split('\n')
      .some(l => /^ ━+ ━+/.test(l))
  expect(hasBar(onPage)).toBe(true)
  const typing = keys(screen, withCursorOn(onPage, 'goal'), 'e')
  expect(typing).toMatchObject({ typing: 'goal', drafts: { goal: { text: 'Pilot ready to announce' } } })
  expect(hasBar(typing)).toBe(false)
  const edited: PanelUi = keys(screen, typing, 'backspace', 'backspace', 'backspace', 'backspace', 'backspace')
  const lines = text(screen, edited).split('\n')
  expect(lines.some(l => l.includes(GOAL_FIELD.placeholder))).toBe(true)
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
  expect(hasBar(cancelled)).toBe(true)
})

test('with no goal, Set a goal sits on the Goal heading row above the line that says so, and s opens an empty field', () => {
  const screen = screenWith({})
  expect(stepsKeyRows(screen.view, () => false, true)[0]?.id).toBe('goal')
  const onGoal = withCursorOn(onPage, 'goal')
  const shown = text(screen, onGoal).split('\n')
  expect(lineAt(shown, 'Goal ─')).toBe(lineAt(shown, '↵ Set a goal'))
  expect(lineAt(shown, '↵ Set a goal')).toBeLessThan(lineAt(shown, 'No goal yet.'))
  const typing = keys(screen, onGoal, 's')
  expect(typing).toMatchObject({ typing: 'goal', drafts: { goal: { text: '' } } })
  expect(
    text(screen, typing)
      .split('\n')
      .some(l => /esc Cancel.*↵ Set\s*$/.test(l)),
  ).toBe(true)
})

test('in a short panel, after Remove its Set a goal shows, even from a page scrolled past it', () => {
  const removed = keyed(withGoal(), withCursorOn({ ...onPage, pageTop: 4 }, 'goal'), 'r', NOW).ui
  const lines = drawPanel(screenWith({}), removed, 60, NOW, style, 14).lines.map(strip)
  expect(lineAt(lines, 'Pilot ready to announce')).toBe(-1)
  expect(lineAt(lines, 'Set a goal')).toBeGreaterThan(-1)
})

test('in a narrow panel, the goal’s buttons wrap under its heading’s rule, at the right edge, with nothing cut', () => {
  const lines = text(withGoal(), withCursorOn(onPage, 'goal'), 24).split('\n')
  const at = lineAt(lines, 'Goal ─')
  expect(lines[at]).toMatch(/^ Goal ─+$/)
  expect(lines[at + 1]).toMatch(/^ +↵ Edit · r Remove $/)
  expect(lines[at + 1]!.length).toBe(23)
})
