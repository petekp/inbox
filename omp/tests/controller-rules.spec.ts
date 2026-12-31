import { expect, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { ROW_COPY } from '../../core/view/rows'
import { PRESS_TIMEOUT_MS, sessionView } from '../../core/view/session-view'
import { FOLD_QUIET_MS, NO_HOLDS, PRESS_GUARD_MS, SETTLED_MS, TAB_KEPT_MS } from '../../core/view/timing'
import { DEMO_REPLY_MS, freshUi } from '../../core/view/ui-controller-types'
import type { SettledOutcome } from '../../core/view/ui-controller-types'
import type { ShownTab } from '../../core/view/tabs'
import type { PanelSource } from '../src/controller'
import { demoState } from '../src/demo'
import { OMP_LOOK } from '../src/panel'
import { demoOf, flush, open, sharingUi } from './controller-harness'

const NOT_SENT = { error: 'Not sent: omp is busy', note: null, isUnconfirmed: false } satisfies SettledOutcome

const OPENED_AT = 1_700_000_000_000

async function openedOn(tab: ShownTab, isAsksEmpty = false, leftAt: number | null = null) {
  const demo = demoOf(() => OPENED_AT)
  const shown: ShownTab[] = []
  const { panel } = open({
    savedUi: async () => ({ ...freshUi(OMP_LOOK, tab), leftAt }),
    shown: t => void shown.push(t),
    screen: async (holds, notes) => {
      const screen = await demo.screen(holds, notes)
      if (!isAsksEmpty) return screen
      const needsYou = { ...screen.view.needsYou, questions: [], tasks: [], prs: [], count: 0 }
      return { ...screen, view: { ...screen.view, needsYou } }
    },
  })
  await panel.start()

  return shown.at(-1)
}

test('a panel reopened on another row tab moves to Asks while a row waits there, and otherwise keeps its tab', async () => {
  expect(await openedOn('findings')).toBe('needsYou')
  expect(await openedOn('findings', true)).toBe('findings')
})

test('a panel left on the Status page moves to Asks after a minute while a row waits there, and otherwise keeps it', async () => {
  expect(await openedOn('overview', false, OPENED_AT - TAB_KEPT_MS)).toBe('needsYou')
  expect(await openedOn('overview', false, OPENED_AT - TAB_KEPT_MS + 1)).toBe('overview')
  expect(await openedOn('overview', true, OPENED_AT - TAB_KEPT_MS)).toBe('overview')
})

test('opening the panel retries unread drafts and the first screen independently', async () => {
  const demo = demoOf(() => 1_700_000_000_000)
  let savedFails = true
  let screenFails = true
  let shown = ''
  const { panel, runFor } = open({
    savedUi: async () => {
      if (savedFails) throw new Error('drafts unavailable')
      return { ...freshUi(OMP_LOOK, 'overview'), leftAt: OPENED_AT }
    },
    screen: (holds, notes) =>
      screenFails ? Promise.reject(new Error('screen unavailable')) : demo.screen(holds, notes),
    shown: tab => {
      shown = tab
    },
  })
  await panel.start()
  savedFails = false
  await runFor(1000)
  expect(shown).toBe('')
  screenFails = false
  await runFor(1000)
  expect(shown).toBe('overview')
  panel.dispose()
})

async function agentClosing() {
  let notify = () => {}
  const harness = open({
    onChange: listener => {
      notify = listener
      return () => {}
    },
  })
  const state = demoState(harness.now())
  harness.source.screen = async (holds, notes) => ({
    ...(await demoOf(harness.now).screen(holds, notes)),
    view: sessionView(state, harness.now(), SETTLED_MS, holds, notes),
  })
  await harness.panel.start()
  const close = async (id: string) => {
    state.ledger = closeItem(state.ledger, id, { how: 'claude', outcome: 'closed by omp: done' }, harness.now())
    notify()
    await flush()
  }
  const selected = () => harness.panel.render(200).find(l => l.includes('❯')) ?? ''

  return { ...harness, close, selected }
}

test('a close by the agent waits while keys came within FOLD_QUIET_MS, then moves the cursor to the next waiting row on its own', async () => {
  const { panel, close, selected, runFor } = await agentClosing()
  panel.handleInput('down')
  expect(selected()).toContain('Bring a dismissed glance back')
  await close('d12')
  expect(selected()).toContain('Bring a dismissed glance back')
  await runFor(FOLD_QUIET_MS)
  expect(selected()).toContain('Show glances while you are walking')
})

test('a close by the agent after keys went quiet moves the cursor at once', async () => {
  const { panel, close, selected, advance } = await agentClosing()
  panel.handleInput('down')
  advance(FOLD_QUIET_MS)
  await close('d12')
  expect(selected()).toContain('Show glances while you are walking')
})

async function heldPress(overrides: Parameters<typeof open>[0] = {}) {
  const answers: ((outcome: SettledOutcome) => void)[] = []
  const harness = open({ press: () => new Promise(resolve => answers.push(resolve)), ...overrides })
  await harness.panel.start()
  for (const [key, text] of [['t'], ['o', 'o'], ['h', 'h'], ['enter']] as [string, string?][]) {
    harness.panel.handleInput(key, text)
    await flush()
  }
  const answer = async (outcome: SettledOutcome) => {
    answers.shift()!(outcome)
    await flush()
    await flush()
  }
  const field = () => {
    const lines = harness.panel.render(80)
    const at = lines.findIndex(l => l.includes('Your answer:'))
    return at < 0 ? null : lines[at + 1]!.replace(/^ │ /, '').trim()
  }

  return { ...harness, answer, field }
}

test('a refused reply reopens its field with the words when the person has not moved', async () => {
  const { answer, field } = await heldPress()
  expect(field()).toBeNull()
  await answer(NOT_SENT)
  expect(field()).toBe('oh')
})

test('a refused reply leaves its field shut when the person moved meanwhile, and Reply then opens with the words', async () => {
  const { panel, answer, field, advance } = await heldPress()
  advance(1)
  panel.handleInput('down')
  await answer(NOT_SENT)
  expect(field()).toBeNull()
  panel.handleInput('up')
  panel.handleInput('t')
  expect(field()).toBe('oh')
})

async function lostField(lose: (source: PanelSource, question: { id: string; option: string }) => Promise<unknown>) {
  const harness = open()
  const { panel, source, pressed, runFor } = harness
  await panel.start()
  const question = (await source.screen(NO_HOLDS, {})).view.needsYou.questions[0]
  const option = question?.item?.options[0]
  if (!question || !option) throw new Error('the demo asks no question with options')
  const type = (words: string) => [...words].forEach(c => panel.handleInput(c, c))
  const cursorLine = () => panel.render(200).find(l => l.trimStart().startsWith('❯')) ?? ''
  panel.handleInput('t')
  type('half')
  await lose(source, { id: question.id, option })
  await runFor(100)
  pressed.length = 0

  return { ...harness, question, type, cursorLine, page: () => panel.render(200).join('\n') }
}

const answeredElsewhere = (source: PanelSource, { id, option }: { id: string; option: string }) =>
  source.press({ action: 'answer', id, option }, NO_HOLDS, 99)

test('words typed on after another app’s answer closes the open field reach no row, and Escape gives the keys back', async () => {
  const { panel, pressed, calls, question, type, cursorLine, page } = await lostField(answeredElsewhere)
  expect(page()).not.toContain('half')
  expect(page()).toContain(ROW_COPY.fieldLost)
  type(' but ok, 3 of them')
  panel.handleInput('alt+backspace')
  type('a')
  panel.handleInput('enter')
  await flush()
  expect(pressed).toEqual([])
  expect(cursorLine()).toContain(question.title)

  panel.handleInput('escape')
  expect(calls.closes).toBe(0)
  expect(page()).not.toContain(ROW_COPY.fieldLost)
  type('u')
  await flush()
  expect(pressed).toEqual([{ action: 'undo', id: question.id }])
})

test('a row folded from another app closes its open field, and its words send nothing', async () => {
  const { panel, pressed, type, page } = await lostField((source, { id }) => source.collapse(id, true))
  expect(page()).toContain(ROW_COPY.fieldLost)
  type(' done')
  panel.handleInput('enter')
  await flush()
  expect(pressed).toEqual([])
})

test('a reply’s draft stays while its press is out, and leaves once the session saves the reply as sent', async () => {
  const { kept, overrides } = sharingUi()
  let release = async () => {}
  let clock = () => 0
  const demo = demoOf(() => clock())
  const harness = open({
    ...overrides,
    screen: demo.screen,
    demoReply: demo.demoReply,
    onChange: demo.onChange,
    press: (p, holds, pressId) =>
      new Promise(resolve => {
        release = async () => resolve(await demo.press(p, holds, pressId))
      }),
  })
  clock = harness.now
  await harness.panel.start()
  for (const [key, text] of [['t'], ['o', 'o'], ['h', 'h'], ['enter']] as [string, string?][]) {
    harness.panel.handleInput(key, text)
    await flush()
  }
  expect(Object.values(kept.drafts).map(d => d.text)).toEqual(['oh'])
  await release()
  await flush()
  await flush()
  expect(Object.values(kept.drafts).map(d => d.text)).toEqual(['oh'])
  await harness.runFor(2 * DEMO_REPLY_MS)
  expect(Object.values(kept.drafts).map(d => d.text)).toEqual([])
})

test.each(['accepted', 'refused'])(
  'Dismiss moves the cursor and Undo shows Sending on that row until %s',
  async outcome => {
    const { panel, source, runFor } = open({ onChange: () => () => {} })
    await panel.start()
    panel.handleInput('x')
    await runFor(PRESS_GUARD_MS)
    const title = 'Dismiss a glance with a pinch'
    const lines = panel.render(200)
    const at = lines.findIndex(l => l.includes(title))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(lines[at]).toContain('Dismissed')
    expect(lines[at + 1]).toContain('u Undo')
    expect(lines.find(l => l.includes('❯'))).toContain('Bring a dismissed glance back')

    const deliver = source.press
    let release = () => {}
    const held = new Promise<void>(resolve => (release = resolve))
    source.press = async (...args) => {
      await held
      return outcome === 'accepted' ? deliver(...args) : NOT_SENT
    }
    panel.handleInput('u')
    const pending = panel.render(200)
    expect(pending[at]).toContain(title)
    expect(pending[at]).toContain('Sending…')
    expect(pending[at + 1]).toBe(lines[at + 1])
    await runFor(PRESS_GUARD_MS)
    const narrow = panel.render(30)
    expect(narrow.find(l => l.includes('Dismiss'))).toContain('Sending…')
    expect(panel.render(16).join('\n')).toContain('Sending…')
    await runFor(SETTLED_MS)
    expect(panel.render(200).find(l => l.includes(title))).toContain('Sending…')
    release()
    await flush()
    const restored = panel.render(200)
    if (outcome === 'accepted') expect(restored.join('\n')).toContain(title)
    else expect(restored.join('\n')).toContain('omp is busy')
    expect(restored.join('\n')).not.toContain('Sending…')
    expect(restored.join('\n')).not.toContain('u Undo')
  },
)

test('a refused Undo shows its error on the dismissed row and a retry can reopen it', async () => {
  const { panel, source, runFor } = open({}, 19)
  await panel.start()
  panel.handleInput('x')
  await runFor(PRESS_GUARD_MS)
  const deliver = source.press
  source.press = async () => NOT_SENT
  panel.handleInput('u')
  await flush()
  const lines = () => panel.render(42).join('\n')
  expect(lines()).toMatch(/Dismiss a glance[^\n]*\n[^\n]*\n.*Dismissed\n.*u Undo\n.*Not sent: omp is busy/)
  expect(lines()).not.toContain('Sending…')
  const compact = panel.render(16).join('\n')
  expect(compact).toContain('u Undo')
  expect(compact.replace(/\s+/g, ' ')).toContain(NOT_SENT.error)

  source.press = deliver
  panel.handleInput('u')
  expect(lines()).toMatch(/Dismiss a glance[^\n]*Sending…/)
  expect(lines()).not.toContain('omp is busy')
  await flush()
  const reopened = await source.screen(NO_HOLDS, {})
  expect(reopened.view.needsYou.questions.find(r => r.id === 'd11')?.state.is).toBe('open')
  expect(lines()).not.toMatch(/Sending…|omp is busy|u Undo/)
  panel.dispose()
})

test('a refused Cancel shows the whole reply and its reason at every width', async () => {
  const reply =
    'Use the staging box for the first week, then move the whole queue over once the backfill has caught up by Friday.'
  const { panel, source, runFor } = open()
  await panel.start()
  panel.handleInput('t')
  for (const ch of reply) panel.handleInput(ch, ch)
  panel.handleInput('enter')
  await flush()
  await runFor(PRESS_GUARD_MS)
  source.press = async () => NOT_SENT
  panel.handleInput('u')
  await flush()
  const words = (width: number) =>
    panel
      .render(width)
      .join(' ')
      .replace(/[│\s]+/g, ' ')
  for (let width = 30; width <= 60; width++) {
    expect(words(width)).toContain(reply)
    expect(words(width)).toContain(NOT_SENT.error)
  }
  panel.dispose()
})

test('the line of a spent Undo stays under its row while the person uses the list, and closes once they stop', async () => {
  const { panel, runFor } = open()
  await panel.start()
  const nextRowAt = () => panel.render(100).findIndex(l => l.includes('Bring a dismissed'))
  panel.handleInput('t')
  for (const ch of 'Pinch') panel.handleInput(ch, ch)
  panel.handleInput('enter')
  await flush()
  const under = nextRowAt()
  await runFor(SETTLED_MS - 100)
  panel.handleInput('j')
  await runFor(200)
  expect(panel.render(100).join('\n')).not.toContain('u Cancel')
  expect(nextRowAt()).toBe(under)
  await runFor(FOLD_QUIET_MS)
  expect(nextRowAt()).toBeLessThan(under)
  panel.dispose()
})

test('a refusal does not restart the Undo window', async () => {
  const { panel, source, runFor } = open()
  await panel.start()
  panel.handleInput('x')
  await flush()
  await runFor(SETTLED_MS - 100)
  source.press = async () => NOT_SENT
  panel.handleInput('u')
  await flush()
  const lines = () => panel.render(100).join('\n')
  expect(lines()).toMatch(/Dismiss a glance[^\n]*Dismissed *\n.*u Undo *\n.*Not sent: omp is busy/)
  await runFor(100)
  expect(lines()).toContain('Bring a dismissed')
  expect(lines()).not.toContain('u Undo')
  panel.dispose()
})

test('a short panel reveals the pending Undo until the next navigation key', async () => {
  const { panel, source, runFor } = open({}, 19)
  await panel.start()
  panel.handleInput('x')
  await runFor(PRESS_GUARD_MS)
  source.press = () => new Promise(() => {})
  const lines = () => panel.render(42).join('\n')
  expect(lines()).toContain('Bring a dismissed')
  panel.handleInput('u')
  expect(lines()).toMatch(/Dismiss a glance[^\n]*Sending…/)
  await runFor(PRESS_GUARD_MS)
  for (const key of ['u', 'unbound']) {
    panel.handleInput(key)
    expect(lines()).toMatch(/Dismiss a glance[^\n]*Sending…/)
  }
  panel.handleInput('j')
  expect(lines()).toMatch(/❯.*Show glances/)
  expect(lines()).not.toContain('Sending…')
  panel.dispose()
})

test('an action key reveals the row hidden by a pending Undo before it can act on that row', async () => {
  const { panel, source, runFor, pressed } = open({}, 19)
  await panel.start()
  panel.handleInput('x')
  await runFor(PRESS_GUARD_MS)
  const lines = () => panel.render(42).join('\n')
  const task = 'Check the glances'
  const selected = /❯.*Check the glances/
  for (let i = 0; i < 8 && !selected.test(lines()); i++) panel.handleInput('j')
  expect(lines()).toMatch(selected)
  const deliver = source.press
  source.press = (...args) => (args[0].action === 'undo' ? new Promise(() => {}) : deliver(...args))
  panel.handleInput('u')
  await runFor(PRESS_GUARD_MS)
  expect(lines()).toContain('Sending…')
  expect(lines()).not.toContain(task)
  panel.handleInput('x')
  expect(lines()).toMatch(selected)
  expect(pressed).toEqual([{ action: 'dismiss', id: 'd11' }])
  panel.handleInput('x')
  await flush()
  const updated = await source.screen({ ...NO_HOLDS, shownSince: 0 }, {})
  expect(updated.view.needsYou.tasks.find(t => t.title.includes(task))?.state.is).toBe('settled')
  expect(pressed.at(-1)).toMatchObject({ action: 'dismiss', id: 'd16' })
  panel.dispose()
})

test('a read started before Undo cannot hide it, and a timed-out Undo releases the dismissed row', async () => {
  let refresh = () => {}
  const { panel, source, advance, runFor } = open({
    onChange: listener => {
      refresh = listener
      return () => {}
    },
  })
  await panel.start()
  panel.handleInput('x')
  await runFor(PRESS_GUARD_MS)
  const screen = source.screen
  let release = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  let reading = false
  source.screen = async (...args) => {
    reading = true
    await held
    return screen(...args)
  }
  source.press = () => new Promise(() => {})
  refresh()
  expect(reading).toBe(true)
  panel.handleInput('u')
  const lines = () => panel.render(100).join('\n')
  expect(lines()).toMatch(/Dismiss a glance[^\n]*Sending…/)
  advance(SETTLED_MS)
  release()
  await flush()
  expect(lines()).toMatch(/Dismiss a glance[^\n]*Sending…/)
  await runFor(PRESS_TIMEOUT_MS - SETTLED_MS - 1)
  expect(lines()).toContain('Sending…')
  await runFor(1)
  expect(lines()).toContain('Bring a dismissed')
  expect(lines()).not.toMatch(/Dismiss a glance|u Undo|Sending…/)
  panel.dispose()
})

test('a panel closed while Help shows opens again on its tab, not on Help', async () => {
  const { overrides } = sharingUi()
  const first = open(overrides)
  await first.panel.start()
  first.panel.handleInput('?')
  expect(first.panel.render(80).join('\n')).toContain('help')
  first.panel.dispose()
  const second = open(overrides)
  await second.panel.start()
  expect(second.panel.render(80).join('\n')).toContain('Questions')
})

test('a read that fails at a wake is tried again, so the panel still redraws when a later row’s error goes', async () => {
  let isFailing = false
  let clock = () => 0
  const demo = demoOf(() => clock())
  const harness = open({
    screen: async (holds, notes) => {
      if (isFailing) throw new Error('unreadable')
      return demo.screen(holds, notes)
    },
    press: async () => NOT_SENT,
  })
  clock = harness.now
  const { panel, runFor, calls } = harness
  await panel.start()
  panel.handleInput('b')
  await flush()
  await flush()
  await runFor(2000)
  panel.handleInput('down')
  panel.handleInput('b')
  await flush()
  await flush()
  isFailing = true
  await runFor(SETTLED_MS - 1000)
  isFailing = false
  const rendersBefore = calls.renders
  await runFor(2 * SETTLED_MS)
  expect(calls.renders).toBeGreaterThan(rendersBefore)
})
