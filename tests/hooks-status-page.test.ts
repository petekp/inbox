import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { revealRow } from '../hooks/mod/mod-pane-scroll'
import type { FoldProps } from '../hooks/pane/fold-client'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { isSubjectSeen, LOOK_MIN_MS } from '../core/domain/status-children'
import { statusPage } from '../core/view/status-page'
import { w, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'

test('a look starts when the Status page shows, the page shows the goal’s steps in place of rows, binds only the View key of the ask that holds a step, j and k wrap past its last and first rows, View shows Asks with its ask selected, and an ask names the subject it holds up', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'NEW: working | Runtime | Node or Python\nLINK: i1 | Runtime\nGOAL: Greeting CLI on npm | working Runtime chosen; queued Published\nSERVES: s1 | m1'

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ text: /Holds up Runtime/ })).toBeDefined()

  const lookOf = () => JSON.parse(w.stored.get('s:session-1') ?? '{}').ledger.overview.look
  expect(lookOf()).toBeNull()
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(lookOf()).toEqual({ startedAt: clock.now() })
  expect((await pane.find({ key: 'status-m1-name' }))?.text).toMatch(/^Runtime chosen\s*Needs you$/)
  expect((await pane.find({ key: 'status-m1-i1-text' }))?.text).toBe('Use Node or Python?')
  expect((await pane.find({ key: 'status-m1-i1' }))?.text).toContain('?')
  expect((await pane.find({ key: 'status-m2-name' }))?.text).toBe('Published')
  expect(await pane.find({ key: 'answer-i1-0' })).toBeUndefined()
  const rowKeys = async () =>
    (await pane.findAll({ type: 'Button' }))
      .map(b => b.key ?? '')
      .filter(k => /^(show-row|toggle-fold|type-goal|remove-goal)-.*-key$/.test(k))
  expect(await rowKeys()).toEqual(['show-row-m1-i1-key'])
  expect((await pane.find({ key: 'show-row-m1-i1' }))?.text).toBe('v: View question')
  await pane.press({ key: 'previous' })
  expect(await rowKeys()).toEqual(['type-goal-goal-key', 'remove-goal-goal-key'])
  await pane.press({ key: 'previous' })
  expect(await rowKeys()).toEqual(['show-row-loose-i2-key'])
  await pane.press({ key: 'next' })
  await pane.press({ key: 'next' })
  expect(await rowKeys()).toEqual(['show-row-m1-i1-key'])

  await pane.press({ key: 'show-row-m1-i1-key' })
  await clock.settle()
  expect(lookOf()).toBeNull()
  expect(await pane.find({ key: 'goal-heading' })).toBeUndefined()
  expect(await pane.find({ key: 'view-i1' })).toBeDefined()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()

  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i1', answer: 'Node' })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(await pane.find({ key: 'status-m1-name' })).toBeDefined()
  expect(await pane.find({ key: 'show-row-m1-i1' })).toBeUndefined()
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
  expect((await pane.find({ key: 'status-s1-name' }))?.text).toBe('Runtime')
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
  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect(saved.ledger.overview.look).toEqual({ startedAt: clock.now() })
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
  expect(await pane.find({ key: 'goal-heading' })).toBeUndefined()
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
      ['show-row-m2-pr:acme/visor#31', 'view-pr:acme/visor#31'],
      ['show-row-m3-d11', 'view-d11'],
      ['show-row-loose-d17', 'view-d17'],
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

test('a press unfolds the line that counts open work the goal does not need and a second folds it, j selects it so f unfolds it, and desktop’s fold line takes its click and keeps a Status row’s mark column', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply =
    'HEAD: Pilot | Shipping the pilot\nNEW: working | Fixes | built\nNEW: queued | Docs | drafted\nNEW: queued | Icons | drawn\nGOAL: Pilot ready to announce | working Fixes built; queued Announced\nSERVES: s1 | m1\nSERVES: s2 | -\nSERVES: s3 | -'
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
  await pane.press({ key: 'fold-status-more-open' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()
  await pane.press({ key: 'fold-status-more-open' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeUndefined()

  for (let n = 0; n < 9 && !(await pane.find({ key: 'toggle-fold-more-open-key' })); n++) {
    await pane.press({ key: 'next' })
    await clock.settle()
  }
  await pane.press({ key: 'toggle-fold-more-open-key' })
  await clock.settle()
  expect(await pane.find({ key: 'status-s2' })).toBeDefined()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const desktopFold = async () =>
    (await desktop.find({ key: 'fold-status-more-open' }))?.props.props as FoldProps | undefined
  expect(await desktop.find({ key: 'fold-status-more-open' })).toMatchObject({ type: 'Client' })
  expect(await desktopFold()).toMatchObject({ isUnfolded: true })
  const fold = await desktopFold()
  if (!fold) throw new Error('Missing the desktop Status fold')
  await click(desktop, { x: Math.ceil(fold.frameInsetCells + fold.textAt), y: 0, in: 'fold-status-more-open' })
  await clock.settle()
  expect((await desktopFold())?.isUnfolded).toBe(false)
  expect(await desktop.find({ key: 'status-s2' })).toBeUndefined()
})
