import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { revealRow } from '../hooks/mod/mod-pane-scroll'
import type { FoldProps } from '../hooks/pane/fold-client'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { isSubjectSeen, LOOK_MIN_MS } from '../core/domain/status-children'
import { statusPage } from '../core/view/status-page'
import { w, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'

test('a look starts when the Status page shows, the page shows the head and the subjects in place of rows, binds only the held subject’s ask row View key, j and k wrap past its last and first rows, View shows Asks with its ask selected, and an ask names the subject it holds up', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: working | Runtime | Node or Python\nLINK: i1 | Runtime\nNEW: working | Plan | being written\nDONE: s2 | written'

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ text: /Holds up Runtime/ })).toBeDefined()

  const lookOf = () => {
    const saved = [...w.stored].find(([k]) => k.startsWith('s:'))
    return saved && JSON.parse(saved[1]).ledger.overview.look
  }
  expect(lookOf()).toBeNull()
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(lookOf()).not.toBeNull()
  expect((await pane.find({ key: 'status-head' }))?.text).toMatch(
    /^Adding a greeting CLI ─+Building a CLI that greets by name$/,
  )
  expect((await pane.find({ key: 'status-s1-name' }))?.text).toBe('Runtime')
  expect((await pane.find({ key: 'status-s1-ask-text' }))?.text).toBe('Use Node or Python?')
  expect((await pane.find({ key: 'status-s1-ask' }))?.text).toContain('?')
  expect((await pane.find({ key: 'status-s1-text' }))?.text).toBe('Node or Python')
  expect((await pane.find({ key: 'status-s1' }))?.text).not.toContain('◆')
  expect((await pane.find({ key: 'status-s2-text' }))?.text).toBe('written')
  expect(await pane.find({ key: 'answer-i1-0' })).toBeUndefined()
  const rowKeys = async () =>
    (await pane.findAll({ type: 'Button' }))
      .map(b => b.key ?? '')
      .filter(k => k.endsWith('-key') && !k.startsWith('tab-'))
  expect(await rowKeys()).toEqual(['show-row-s1-ask-key', 'no-row-d-key', 'no-row-x-key', 'last-undo-key'])
  expect((await pane.find({ key: 'show-row-s1-ask' }))?.text).toBe('v: View question')
  expect(await pane.find({ key: 'show-row-s2-ask' })).toBeUndefined()
  await pane.press({ key: 'next' })
  expect(await rowKeys()).toEqual(['type-goal-goal-key', 'no-row-d-key', 'no-row-x-key', 'last-undo-key'])
  await pane.press({ key: 'previous' })
  expect(await rowKeys()).toEqual(['show-row-s1-ask-key', 'no-row-d-key', 'no-row-x-key', 'last-undo-key'])
  await pane.press({ key: 'no-row-d-key' })
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'No lint script',
    detail: 'Only tests run.',
  })
  await clock.settle()
  expect(await pane.find({ key: 'status-head' })).toBeDefined()
  expect(await rowKeys()).toEqual(['show-row-s1-ask-key', 'no-row-d-key', 'no-row-x-key', 'last-undo-key'])

  await pane.press({ key: 'show-row-s1-ask-key' })
  await clock.settle()
  expect(lookOf()).toBeNull()
  expect(await pane.find({ key: 'status-head' })).toBeUndefined()
  expect(await pane.find({ key: 'view-i1' })).toBeDefined()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  await pane.press({ key: 'tab-findings' })
  expect(await pane.find({ key: 'address-f3' })).toBeDefined()

  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i1', answer: 'Node' })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect((await pane.find({ key: 'status-s1' }))?.text).not.toContain('◆')
  expect(await pane.find({ key: 'show-row-s1-ask' })).toBeUndefined()
  expect(await rowKeys()).toEqual(['type-goal-goal-key', 'no-row-d-key', 'no-row-x-key', 'last-undo-key'])
  expect((await pane.find({ key: 'type-goal-goal' }))?.text).toBe('s: Set a goal')
})

test('a look at the Status that ends while a Status call is out keeps its time, and the answer that lands after it stays unseen', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let session: Parameters<typeof statusPage>[0] | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  const reply = async (text: string, turnId: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await $.turn.complete({ answer: 'Noted.', durationMs: 5, isAborted: false, turnId, reason: 'answer' })
    await clock.settle()
  }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: working | Plan | being written'
  await reply('add a greeting cli', 't1')
  const pane = await $.ui.mount(PANE)
  let release: () => void = () => undefined
  w.statusHold = new Promise<void>(resolve => (release = resolve))
  w.statusReply = 'NEW: working | Command | named greet'
  await reply('name it greet', 't2')
  expect(w.statusPrompts).toHaveLength(2)

  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  const seenAt = session!.ledger.overview?.lastLookAt
  expect(seenAt).toBe(1_000_000 + LOOK_MIN_MS)
  await clock.advance(1)
  release()
  await clock.settle()

  expect(session!.ledger.overview).toMatchObject({ lastLookAt: seenAt, look: null })
  const o = session!.ledger.overview!
  expect(o.subjects.map(x => [x.name, isSubjectSeen(o, x)])).toEqual([
    ['Plan', true],
    ['Command', false],
  ])
})

test('a release build, with no next-build mark, keys Status, Asks, Finds and PRs 1 to 4, draws a Status page a next build saved, tells Claude so, starts a look, and an ask names the subject it holds up', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const prompts: string[] = []
  world($, on, prompts)
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: working | Runtime | Node or Python\nLINK: i1 | Runtime'
  on('state.get', { plugin: 'inbox', key: 'page' } as const, () => ({
    value: { value: 'overview', version: 1 } as never,
  }))
  let shownTab: string | null = null
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    shownTab = e.value?.tab ?? null
    return next(e)
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await clock.settle()
  expect(w.files).toEqual([])
  expect((await pane.find({ key: 'status-head' }))?.text).toMatch(
    /^Adding a greeting CLI ─+Building a CLI that greets by name$/,
  )
  expect(await pane.find({ key: 'answer-i1-0' })).toBeUndefined()
  const tabKeys = (await pane.findAll({ type: 'Button' }))
    .filter(b => (b.key ?? '').startsWith('tab-key-'))
    .map(b => [b.key, b.props.hotkey])
  expect(tabKeys).toEqual([
    ['tab-key-overview', '1'],
    ['tab-key-needsYou', '2'],
    ['tab-key-findings', '3'],
    ['tab-key-prs', '4'],
  ])
  expect(shownTab).toBe('overview')
  expect(prompts.at(-1)).toContain('on its Status tab, which shows a guide to the session')

  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  expect(shownTab).toBe('needsYou')
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ text: /Holds up Runtime/ })).toBeDefined()

  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(shownTab).toBe('overview')
  const saved = [...w.stored].find(([k]) => k.startsWith('s:'))
  expect(saved && JSON.parse(saved[1]).ledger.overview.look).not.toBeNull()
})

test('a release build draws the row tab it saved, with the Status one key away', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  on('state.get', { plugin: 'inbox', key: 'tab' } as const, () => ({
    value: { value: 'findings', version: 1 } as never,
  }))

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'No lint script',
    detail: 'Only tests run.',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ key: 'address-f1' })).toBeDefined()
  expect(await pane.find({ key: 'status-head' })).toBeUndefined()
  await pane.press({ key: 'tab-key-overview' })
  expect(await pane.find({ text: /once the work starts\./ })).toBeDefined()
})

const scrollKeyOf = async (id: string) => {
  let asked: string | null = null
  const scrollTo = async (key: string) => {
    asked = key
    return {}
  }
  await revealRow({ pane: { scrollTo } } as unknown as Parameters<typeof revealRow>[0], 'prs', id, null)

  return asked
}

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, View on a Status row draws the PR or ask it opens where the pane scrolls`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.command.run({ command: 'inbox', args: 'demo' } as never)
    const pane = await $.ui.mount(look === 'terminal' ? PANE : { ...PANE, surface: 'desktop' })
    const showStatus = async () => {
      if (look === 'terminal') return pane.press({ key: 'tab-overview' })
      const { tabs, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
      const before = tabs.slice(
        0,
        tabs.findIndex(t => t.id === 'overview'),
      )
      return click(pane, { x: before.reduce((sum, t) => sum + t.width + gap, 0), y: 1, in: 'tabs' })
    }
    for (const [button, landed] of [
      ['show-row-s1-pr:acme/visor#31', 'view-pr:acme/visor#31'],
      ['show-row-s2-ask', 'view-d17'],
    ] as const) {
      await showStatus()
      await clock.settle()
      await pane.press({ key: button })
      await clock.settle()
      expect(await pane.find({ key: landed })).toBeDefined()
      expect(await scrollKeyOf(landed.slice('view-'.length))).toBe(landed)
    }
  })

test('the Status page says what it is for before the session has any work', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  world($, on, [])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const terminal = await $.ui.mount(PANE)
  await terminal.press({ key: 'tab-key-overview' })
  expect(await terminal.find({ text: /once the work starts\./ })).toBeDefined()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desktop.find({ text: /once the work starts\./ })).toBeDefined()
})

test('finished work shows until a look ends, then leaves the page in the terminal and on desktop', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: working | Runtime | Node chosen\nNEW: working | Plan | being written\nNEW: working | Build | tested\nDONE: s2 | written\nDONE: s3 | passes'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()
  await clock.advance(LOOK_MIN_MS)
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  for (const look of [pane, desktop]) {
    expect(await look.find({ key: 'status-s1' })).toBeDefined()
    expect(await look.find({ key: 'status-s2' })).toBeUndefined()
    expect(await look.find({ key: 'status-s3' })).toBeUndefined()
    expect(await look.find({ text: /\bdone\b/ })).toBeUndefined()
  }
})

test('a press unfolds the line that counts open work the goal does not need and a second folds it, j selects it so f unfolds it, and desktop’s fold line takes its click and keeps a Status row’s mark column', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'HEAD: Pilot | Shipping the pilot\nNEW: working | Fixes | built\nNEW: working | Docs | drafted\nNEW: working | Icons | drawn\nGOAL: Pilot ready to announce | working Fixes built; queued Announced\nSERVES: s1 | m1\nSERVES: s2 | -\nSERVES: s3 | -'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'get the pilot ready', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Under way.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()

  expect(await pane.find({ key: 'status-s2' })).toBeUndefined()
  await pane.press({ key: 'fold-status-more-open-work' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()
  await pane.press({ key: 'fold-status-more-open-work' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeUndefined()

  for (let n = 0; n < 9 && !(await pane.find({ key: 'toggle-fold-more-open-work-key' })); n++) {
    await pane.press({ key: 'next' })
    await clock.settle()
  }
  await pane.press({ key: 'toggle-fold-more-open-work-key' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const desktopFold = async () =>
    (await desktop.find({ key: 'fold-status-more-open-work' }))?.props.props as FoldProps | undefined
  expect(await desktop.find({ key: 'fold-status-more-open-work' })).toMatchObject({ type: 'Client' })
  expect(await desktopFold()).toMatchObject({ isUnfolded: true })
  await desktop.post({ isUnfolded: false }, { in: 'fold-status-more-open-work' })
  await clock.settle()
  expect((await desktopFold())?.isUnfolded).toBe(false)
  expect(await desktop.find({ key: 'status-s2' })).toBeUndefined()
})
