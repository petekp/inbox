import { expect, test } from 'bun:test'

import type { Stop } from '../../types'
import { shownStopOf } from '../../core/view/banners'
import { SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { INITIAL_UI, bandLines, render, withScreenReadFailed } from '../src/panel'
import type { PanelScreen, PanelUi } from '../src/panel'
import { emptyState } from '../src/state'
import {
  cursorOf,
  drawn,
  ESC,
  firstQuestion,
  keyed,
  NOW,
  onRow,
  screenOf,
  strip,
  style,
  text,
  withCursorOn,
} from './panel-harness'

test('the footer names the inbox model, or says there is none and how to get one', () => {
  expect(text(screenOf(), INITIAL_UI)).toContain('inbox model Claude Sonnet 4.5')
  expect(text(screenOf({ modelName: null }), INITIAL_UI)).toContain('no inbox model: set @inbox')
  expect(text(screenOf({ modelName: null, isSignedIn: false }), INITIAL_UI)).toContain(
    'no inbox model: sign in with /login',
  )
})

test('the footer puts the inbox model on its own line when it does not fit beside the hints', () => {
  const lastLines = (screen: PanelScreen, width: number) => drawn(screen, INITIAL_UI, width).map(strip).slice(-2)
  const [hints, named] = lastLines(screenOf(), 60)
  expect(hints).toContain('tab switch')
  expect(named).toContain('inbox model Claude Sonnet 4.5')
  const [, none] = lastLines(screenOf({ modelName: null }), 48)
  expect(none).toContain('no inbox model: set @inbox')
})

test('the footer shows no version, and Help names it, with the next-build mark on a next build', () => {
  expect(text(screenOf(), INITIAL_UI)).not.toContain('v1.2.3')
  const help = { ...INITIAL_UI, isHelpShown: true }
  expect(text(screenOf(), help)).toContain('Inbox v1.2.3')
  expect(text(screenOf({ isNextBuild: true }), help)).toContain('Inbox v1.2.3 · next')
})

test('the demo says its presses send nothing', () => {
  expect(text(screenOf({ isDemo: true }), INITIAL_UI)).toContain('Buttons here send nothing.')
})

test('the band shows the counts with their labels at full brightness, and how to open the inbox', () => {
  const screen = screenOf()
  const line = bandLines(screen, 80, NOW, style)[0]!
  const dimmed = [...line.matchAll(/\x1b\[2m(.*?)\x1b\[22m/g)].map(m => m[1])
  expect(strip(line)).toContain(`Asks ${screen.view.needsYou.count}`)
  expect(strip(line)).toContain(`Finds ${screen.view.findings.count}`)
  expect(dimmed.some(t => t?.includes('Asks') || t?.includes('Finds'))).toBe(false)
  expect(strip(line)).toContain('/inbox to open')
  const empty = { ...screenOf(), view: sessionView(emptyState('s'), NOW, SETTLED_MS) }
  expect([...bandLines(empty, 80, NOW, style)[0]!.matchAll(/\x1b\[2m(.*?)\x1b\[22m/g)].map(m => m[1])).toContain(
    'Nothing needed',
  )
  const withPr = { ...empty, view: { ...empty.view, prs: { ...empty.view.prs, count: 1 } } }
  expect(strip(bandLines(withPr, 80, NOW, style)[0]!)).toContain('PRs 1')
  const delivery = { state: 'held', message: 'Yes', until: NOW, by: null, waitsForMessage: true } as const
  const answer = { at: NOW, action: 'answer', kind: 'handoff', text: 'Yes', delivery } as const
  const unsent = { ...empty, view: { ...empty.view, lastActions: { i1: answer } } }
  expect(strip(bandLines(unsent, 80, NOW, style)[0]!)).toContain('Not sent until you write: Yes')
  const failedLedger = { is: 'stale', since: null, why: 'failed' } as const
  const failed = { ...empty, view: { ...empty.view, sync: { ...empty.view.sync, ledger: failedLedger } } }
  expect(strip(bandLines(failed, 80, NOW, style)[0]!)).toContain('May be out of date')
  expect(text(failed, INITIAL_UI)).toContain('May be out of date')
  expect(strip(bandLines(withScreenReadFailed(empty), 80, NOW, style)[0]!)).toContain('May be out of date')
  expect(strip(bandLines({ ...failed, openDialog: 'question' }, 80, NOW, style)[0]!)).toContain(
    'omp is waiting for your answer',
  )
  expect(strip(bandLines({ ...screen, openDialog: 'question' }, 80, NOW, style)[0]!)).toContain(
    `Asks ${screen.view.needsYou.count}`,
  )
})

test('no drawn line is wider than the panel, and a short panel keeps the selected row in view', () => {
  const screen = screenOf()
  for (const width of [30, 60, 120])
    for (const line of drawn(screen, INITIAL_UI, width)) expect([...strip(line)].length).toBeLessThanOrEqual(width)
  const rows = [...screen.view.needsYou.questions, ...screen.view.needsYou.tasks].filter(r => r.state.is !== 'settled')
  const last = rows.at(-1)!
  const short = render(screen, onRow(last), 80, NOW, style, 12).map(strip)
  expect(short.length).toBeLessThanOrEqual(12)
  expect(short.some(l => l.includes('❯') && l.includes(last.title.slice(0, 20)))).toBe(true)
})

const stopAt = NOW - 120_000

test('a sign-in stop shows once under the tabs with its fix, and the band says it under the counts, or in their place', () => {
  const stop: Stop = { kind: 'sign-in', apiError: null, detail: '401', resets: null, at: stopAt }
  const screen = screenOf({ stop })
  const lines = text(screen, INITIAL_UI).split('\n')
  const at = lines.findIndex(l => l.includes('Not signed in.'))
  expect(lines.join('\n')).toContain('Run /login, then send a message.')
  expect(lines.some(l => l.includes('Stopped'))).toBe(false)
  expect(at).toBeGreaterThanOrEqual(0)
  expect(at).toBeLessThan(lines.findIndex(l => l.includes('Questions')))
  expect(cursorOf(keyed(screen, INITIAL_UI, 'enter', NOW).ui)).toBe(firstQuestion(screen).id)
  const band = bandLines(screen, 120, NOW, style).map(strip)
  expect(band[1]).toContain('Not signed in. Run /login, then send a message.')
  expect(band[1]).not.toContain('Stopped')
  const signedOut = { is: 'stale', since: null, why: 'signed-out' } as const
  const view = sessionView(emptyState('s'), NOW, SETTLED_MS)
  const empty = { ...screen, view: { ...view, sync: { ...view.sync, ledger: signedOut } } }
  const emptyBand = bandLines(empty, 120, NOW, style).map(strip)
  expect(emptyBand).toHaveLength(1)
  expect(emptyBand[0]).toContain('Not signed in. Run /login, then send a message.')
  expect(emptyBand[0]).not.toContain('May be out of date')
  expect(text(empty, INITIAL_UI)).toContain('May be out of date')
})

test('a turn whose omp closed draws its stop on Asks and in the band, with Resume', () => {
  const s = emptyState('s')
  const activeTurn = { turn: s.presence.turnsStarted, runner: null, at: stopAt, isLost: true as const }
  const closed = { ...s, presence: { ...s.presence, activeTurn } }
  const screen = screenOf({ view: sessionView(closed, NOW, SETTLED_MS), stop: shownStopOf(closed) })
  const shown = text(screen, INITIAL_UI)
  expect(shown).toContain('Stopped')
  expect(shown).toContain('The agent closed before it finished.')
  expect(shown).toContain('↵ Resume ')
  expect(shown).not.toContain('All caught up')
  const band = bandLines(screen, 120, NOW, style).map(strip)
  expect(band).toHaveLength(1)
  expect(band[0]).toContain('the agent closed before it finished.')
  expect(keyed(screen, INITIAL_UI, 'enter', NOW).press).toEqual({ action: 'resume' })
})

test('an API error stop opens on Resume, which reads Resuming… and presses once', () => {
  const stop: Stop = {
    kind: 'api-error',
    apiError: { cause: 'overloaded', text: null },
    detail: 'overloaded',
    resets: null,
    at: stopAt,
  }
  const screen = screenOf({ stop })
  expect(text(screen, INITIAL_UI)).toContain('↵ Resume ')
  expect(text(screen, INITIAL_UI)).not.toContain('Resume (recommended)')
  const pressed = keyed(screen, INITIAL_UI, 'enter', NOW)
  expect(pressed.press).toEqual({ action: 'resume' })
  expect(text(screen, pressed.ui)).toContain('Resuming…')
  expect(text(screen, pressed.ui)).not.toContain('Resuming… (recommended)')
  expect(text(screen, pressed.ui)).not.toContain('↵ Resuming…')
  expect(keyed(screen, pressed.ui, 'enter', NOW).press).toBeUndefined()

  const { view } = screen
  const elsewhere = {
    kind: 'handoff' as const,
    action: 'resume',
    text: 'Resume',
    at: stopAt + 1,
    turnsStarted: view.turns.turnsStarted,
    delivery: { state: 'queued' as const, message: 'Continue' },
  }
  const sentElsewhere = { ...screen, view: { ...view, lastActions: { ...view.lastActions, session: elsewhere } } }
  expect(text(sentElsewhere, INITIAL_UI)).toContain('Resuming…')

  const sending = { ...elsewhere, delivery: { state: 'unconfirmed' as const, message: 'Continue', id: 'd1' } }
  const attempt = {
    text: 'Continue',
    press: null,
    at: stopAt + 1,
    row: 'session',
    queuedId: null,
    pressedAt: stopAt + 1,
    deliveryId: 'd1',
  }
  const withSend = (phase: 'attempting' | 'uncertain') => ({
    ...screen,
    view: { ...view, lastActions: { ...view.lastActions, session: sending } },
    sent: [{ ...attempt, phase }],
  })
  expect(text(withSend('attempting'), INITIAL_UI)).toContain('Resuming…')
  expect(text(withSend('attempting'), INITIAL_UI)).not.toContain('Not confirmed')
  expect(text(withSend('uncertain'), INITIAL_UI)).not.toContain('Resuming…')
  expect(text(withSend('uncertain'), INITIAL_UI)).toContain('Not confirmed')

  const failedHere = {
    ...INITIAL_UI,
    resumeFailure: { stopAt, at: stopAt + 2, text: 'Not sent: the session went away' },
  }
  expect(text(screen, failedHere)).toContain('Not sent: the session went away')
  expect(text(sentElsewhere, failedHere)).not.toContain('Not sent')
  expect(text(withSend('uncertain'), failedHere)).toContain('Not sent: the session went away')
  expect(text(withSend('uncertain'), failedHere)).not.toContain('Not confirmed')

  const failedBefore = { ...INITIAL_UI, resumeFailure: { stopAt, at: stopAt, text: 'Not sent: the session went away' } }
  expect(text(withSend('uncertain'), failedBefore)).toContain('Not confirmed')
  expect(text(withSend('uncertain'), failedBefore)).not.toContain('Not sent')
})

test("a finding's detail draws its inline Markdown: bold and code stand out, and no marks show", () => {
  const ui = withCursorOn({ ...INITIAL_UI, tab: 'findings' }, 'd20')
  const lines = drawn(screenOf(), ui, 60)
  const shown = lines.map(strip).join(' ').replace(/\s+/g, ' ')

  expect(shown).toContain('Both paths read the hand the same way before acting. One onGesture handler')
  expect(shown).not.toMatch(/\*\*|`/)
  expect(lines.join('')).toContain(`${ESC}1mthe same way${ESC}22m`)
  expect(lines.join('')).toContain(`${ESC}35monGesture${ESC}39m`)
})

test('a quiet button looks different from one whose press is out, and only the one that is out draws muted', () => {
  const screen = screenOf()
  const row = firstQuestion(screen)
  const explainIn = (ui: PanelUi) => {
    const marked = { ...style, tint: (tone: string, _share: number, s: string) => `<${tone}>${s}</>` }
    const line = render(screen, ui, 200, NOW, marked).find(l => strip(l).includes(' Explain'))
    if (!line) throw new Error('Missing Explain button')
    return { isMuted: /<muted>[^<]*Explain/.test(strip(line)) }
  }
  const pressed = keyed(screen, onRow(row), 'e').ui
  const [explain] = Object.values(pressed.pressesOut)
  if (!explain) throw new Error('Explain is not out')
  const later = { ...explain, pressId: explain.pressId + 1, action: 'discuss' }
  const pressedAfter = { ...pressed, pressesOut: { ...pressed.pressesOut, [later.pressId]: later } }
  expect(Object.keys(pressed.pressesOut)).toHaveLength(1)
  expect(explainIn(onRow(row))).toEqual({ isMuted: false })
  expect(explainIn(pressed)).toEqual({ isMuted: true })
  expect(explainIn(pressedAfter)).toEqual({ isMuted: true })
})

test('Asks and Finds draw a heading only for a section with rows', () => {
  const screen = screenOf()
  const { needsYou, findings } = screen.view
  const headingsOn = (tab: 'needsYou' | 'findings', view: Partial<typeof screen.view>) =>
    text({ ...screen, view: { ...screen.view, ...view } }, { ...INITIAL_UI, tab }, 120).match(
      /(Questions|Tasks|Issues|Opportunities|No open \w+)(?= *[\d─\n])/g,
    )
  const ofKind = (kind: 'issue' | 'opportunity') => ({
    findings: { ...findings, rows: findings.rows.filter(r => r.finding?.kind === kind) },
  })

  expect(headingsOn('needsYou', {})).toEqual(['Questions', 'Tasks'])
  expect(headingsOn('needsYou', { needsYou: { ...needsYou, tasks: [] } })).toEqual(['Questions'])
  expect(headingsOn('needsYou', { needsYou: { ...needsYou, questions: [] } })).toEqual(['Tasks'])
  expect(headingsOn('findings', ofKind('issue'))).toEqual(['Issues'])
  expect(headingsOn('findings', ofKind('opportunity'))).toEqual(['Opportunities'])
})
