import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { FOCUS_REST_KEY } from '../hooks/pane/pane-keys'
import { TAB_HEIGHT, tabLinesOf, type TabsProps } from '../hooks/pane/tabs-client'
import { cellWidth } from '../core/domain/text'
import { shownTabs } from '../core/view/tabs'
import { w, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'

test('the terminal draws Help as a question mark tab that opens and closes Help, and Help names the version from the plugin manifest', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /v1\.2\.3/ })).toBeUndefined()
  expect((await pane.find({ key: 'tab-help' }))?.props.label).toBe('?')
  await pane.press({ key: 'tab-help' })
  expect(await pane.find({ text: 'Inbox v1.2.3' })).toBeDefined()
  expect((await pane.find({ key: 'tab-help' }))?.props.label).toBe('?')
  await pane.press({ key: 'tab-help' })
  expect(await pane.find({ text: 'Inbox v1.2.3' })).toBeUndefined()
})

test('Help draws the same page over every tab, and switching tabs closes it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const tabBar = async () => (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  const helpTexts = async () => {
    await click(pane, { x: (await tabBar()).columns - 1, y: 0, in: 'tabs' })
    await clock.settle()
    return (await pane.findAll({ type: 'Text' })).map(t => t.text)
  }
  const { tabs, shown } = await tabBar()
  expect(shown).toBe('needsYou')
  const firstHelp = await helpTexts()
  expect(firstHelp.length).toBeGreaterThan(10)
  await click(pane, { x: 1, y: 1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe(tabs[0]!.id)
  expect((await tabBar()).isHelpShown).toBe(false)
  expect(await helpTexts()).toEqual(firstHelp)
  expect((await tabBar()).isHelpShown).toBe(true)
  await click(pane, { x: 1, y: 1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).isHelpShown).toBe(false)
})

test('Help marks a build that follows the next branch', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.files = ['/.next-build']
  w.paneState = { isShown: true, isFocused: true }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-help' })
  expect(await pane.find({ text: 'Inbox v1.2.3 · next' })).toBeDefined()
})

test('the desktop tab row ends with a Help tab that takes a click to open and close Help, and Help names the version', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']

  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const tabBar = async () => (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  const pressHelp = async () => {
    await click(pane, { x: (await tabBar()).columns - 1, y: 0, in: 'tabs' })
    await clock.settle()
  }
  expect((await tabBar()).help.label).toBe('?')
  await pressHelp()
  expect(await pane.find({ text: 'Inbox v1.2.3' })).toBeDefined()
  expect((await tabBar()).isHelpShown).toBe(true)
  await pressHelp()
  expect(await pane.find({ text: 'Inbox v1.2.3' })).toBeUndefined()
  expect((await tabBar()).isHelpShown).toBe(false)
})

test('/inbox opens on the tab that has rows when the tab it would show is empty', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: false, isFocused: false }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'No lint script',
    detail: 'Only tests run.',
  })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ key: 'address-f1' })).toBeDefined()
})

test('at 20 desktop columns the tabs show their symbols with their counts, at 69 their words, and the Status page draws there', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: working | Runtime | Node or Python\nLINK: i1 | Runtime\nNEW: working | Plan | being written\nDONE: s2 | written'
  w.surfaces = ['desktop']

  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'No lint script',
    detail: 'Only tests run.',
  })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 20 } })
  const tabBar = async () => (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  expect((await tabBar()).tabs.map(t => [t.id, t.label, t.badge])).toEqual(
    shownTabs().map(t => [t.id, t.symbol, t.id === 'needsYou' ? '2' : t.id === 'findings' ? '1' : null]),
  )
  await pane.redraw({ ...PANE.props, bodyColumns: 69 })
  expect((await tabBar()).tabs.map(t => t.label)).toEqual(shownTabs().map(t => t.label))
  expect((await tabBar()).isEachFramed).toBe(true)

  const { tabs, gap } = await tabBar()
  await click(pane, { x: tabs[0]!.width + gap, y: 1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe('needsYou')
  await click(pane, { x: 0, y: 1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe('overview')
  expect((await pane.find({ key: 'status-s1-name' }))?.text).toBe('Runtime')
  expect(await pane.find({ key: 'select-f3' })).toBeUndefined()
})

test('the terminal tabs show their words down to the narrowest pane they fit, docked and inline, and their symbols below it', async ($, on) => {
  const tabs = shownTabs()
  expect(['✅', '👩‍💻', ...tabs.map(t => t.symbol)].map(cellWidth)).toEqual([2, 2, 2, 2, 2, 2])
  mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  for (const placement of ['dock', 'inline'] as const) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement } })
    const names = async (bodyColumns: number) => {
      await pane.redraw({ ...PANE.props, placement, bodyColumns })
      const buttons = await pane.findAll({ type: 'Button' })

      return tabs.flatMap(t => buttons.filter(b => b.key === `tab-${t.id}`).map(b => [t, b.props.label] as const))
    }
    expect((await pane.findAll({ type: 'Button' })).some(b => b.key === 'tab-overview')).toBe(true)
    const namings = []
    for (let bodyColumns = 79; bodyColumns >= 14; bodyColumns--) {
      const drawn = await names(bodyColumns)
      expect(drawn.length).toBeGreaterThan(0)
      const isWords = drawn.every(([t, label]) => label === t.label)
      if (!isWords) for (const [t, label] of drawn) expect(label).toBe(t.symbol)
      namings.push(isWords)
    }
    expect(namings[0]).toBe(true)
    expect(namings.at(-1)).toBe(false)
    expect(namings.indexOf(false)).toBe(namings.lastIndexOf(true) + 1)
    await pane.unmount()
  }
})

test('a PR that arrives with a failing check while the Asks tab is empty moves the pane to the PRs tab', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.ledgerReply = 'NONE'
  let release = () => {}
  let onFetched = () => {}
  let isFetching = false
  on('state.set', { plugin: 'inbox', key: 'session' } as const, async (_$, e, next) => {
    const r = await next(e)
    const wasFetching = isFetching
    isFetching = e.value.prViews.isFetching
    if (wasFetching && !isFetching) onFetched()
    return r
  })
  w.ghAnswers.push(
    {
      match: argv => argv.includes('view') && argv.includes('12'),
      stdout: JSON.stringify({
        number: 12,
        title: 'Add a greeting CLI',
        url: 'https://github.com/acme/greet/pull/12',
        isDraft: false,
        state: 'OPEN',
        baseRefName: 'main',
        mergeable: 'MERGEABLE',
        reviewDecision: 'REVIEW_REQUIRED',
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            name: 'test',
            status: 'COMPLETED',
            conclusion: 'FAILURE',
            detailsUrl: 'https://github.com/acme/greet/actions/runs/7/job/1',
          },
        ],
      }),
      hold: () => new Promise(r => (release = r)),
    },
    {
      match: argv => argv.includes('graphql'),
      stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } }),
    },
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: 'All caught up' })).toBeDefined()
  await $.prompt.submit({ text: 'open the PR', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Opened https://github.com/acme/greet/pull/12.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  expect(isFetching).toBe(true)
  expect(await pane.find({ text: 'All caught up' })).toBeDefined()

  const fetched = new Promise<void>(r => (onFetched = r))
  release()
  await fetched
  await clock.settle()
  expect(await pane.find({ text: 'All caught up' })).toBeUndefined()
  expect(await pane.find({ text: /Add a greeting CLI/ })).toBeDefined()
})

test('the desktop tabs and the Help tab fit one line at the narrowest dock, by their symbols, then by their words from a few columns wider, and narrower still they wrap, each line within the pane, and a tab on the second line takes its click', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 26 } })
  const tabBar = async () => await pane.find({ key: 'tabs' })
  const narrowest = (await tabBar())?.props.props as TabsProps
  expect(narrowest.tabs.map(t => t.id)).toEqual(shownTabs().map(t => t.id))
  expect(narrowest.tabs.map(t => t.label)).toEqual(shownTabs().map(t => t.symbol))
  expect(tabLinesOf(narrowest)).toHaveLength(1)
  await pane.redraw({ ...PANE.props, bodyColumns: 32 })
  const wider = (await tabBar())?.props.props as TabsProps
  expect(wider.tabs.map(t => t.label)).toEqual(shownTabs().map(t => t.label))
  expect(tabLinesOf(wider)).toHaveLength(1)
  await pane.redraw({ ...PANE.props, bodyColumns: 12 })
  const wrapped = (await tabBar())?.props.props as TabsProps
  const { gap, columns, help } = wrapped
  const lines = tabLinesOf(wrapped)
  expect(lines.length).toBeGreaterThan(1)
  lines.forEach((line, n) =>
    expect(
      line.reduce((sum, t) => sum + t.width, gap * (line.length - 1)) + (n === 0 ? gap + help.width : 0),
    ).toBeLessThanOrEqual(columns),
  )
  expect((await tabBar())?.props.height).toBe(TAB_HEIGHT * lines.length)
  const last = lines.at(-1)![0]!
  await click(pane, { x: 1, y: TAB_HEIGHT * (lines.length - 1) + 1, in: 'tabs' })
  await clock.settle()
  expect(((await tabBar())?.props.props as TabsProps).shown).toBe(last.id)
})

test('an empty Asks tab’s title keeps its place at the centre when its running mark shows, docked in the terminal and on desktop, and starts at the inline pane’s left edge', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  on('session.turns', () => ({ value: 1 }))
  on('model.fork', () => ({ value: { isAnswered: false as const, reason: 'nothing-to-fork' as const } }))
  w.transcriptRows = [{ role: 'user', text: 'Add a greeting CLI.', toolUses: [] }]
  let release = () => {}
  w.ledgerHold = new Promise<void>(resolve => (release = resolve))
  w.ledgerReply = 'NONE'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' } as never)
  type Kid = { type: string; props: { width?: number }; children?: unknown[] }
  const textOf = (k: Kid) => (k.children ?? []).filter(c => typeof c === 'string').join('')
  const desktop = { ...PANE, surface: 'desktop' as const }
  const inline = { ...PANE, props: { ...PANE.props, placement: 'inline' as const } }
  const titleRow = async (mount: typeof PANE | typeof inline | typeof desktop) => {
    const pane = await $.ui.mount(mount)
    const boxes = await pane.findAll({ type: 'Box' })
    const isTitle = (k: Kid) => k.type === 'Text' && textOf(k) === 'All caught up'
    const row = boxes.find(b => b.props.flexDirection === 'row' && (b.children as Kid[]).some(isTitle))
    const kids = (row?.children ?? []) as Kid[]
    const at = kids.findIndex(isTitle)
    if (!row || at < 0)
      throw new Error(`no title row on the empty Asks tab in ${mount.surface}, ${mount.props.placement}`)
    await pane.unmount()
    const room = (side: Kid[]) => side.reduce((sum, k) => sum + (k.props.width ?? cellWidth(textOf(k))), 0)

    return {
      before: room(kids.slice(0, at)),
      after: room(kids.slice(at + 1)),
      hasMark: kids.slice(at + 1).some(k => (k.children ?? []).length > 0),
    }
  }
  const running = [await titleRow(PANE), await titleRow(desktop)]
  const inlineRunning = await titleRow(inline)
  release()
  await clock.settle()
  const hidden = [await titleRow(PANE), await titleRow(desktop)]
  const inlineHidden = await titleRow(inline)

  ;['terminal', 'desktop'].forEach((surface, n) => {
    expect(hidden[n]?.hasMark, surface).toBe(false)
    expect(hidden[n]?.after, surface).toBeGreaterThan(0)
    expect(running[n]?.hasMark, surface).toBe(true)
    expect(running[n]?.before, surface).toBe(running[n]?.after)
    expect(running[n]?.before, surface).toBe(hidden[n]?.before)
  })
  expect(inlineRunning.hasMark).toBe(true)
  expect([inlineHidden.before, inlineRunning.before]).toEqual([0, 0])
})

test('the unseen Button that takes the focus in the inline pane stands at the top line in view after a scroll', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.engineVersion = '2.1.358'
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: 'demo' } as never)
  await clock.settle()
  const propsAt = (offset: number) => ({
    ...PANE.props,
    ...{ placement: 'inline' as const, bodyColumns: 100, scroll: { offset, bodyRows: 20 } },
  })
  const pane = await $.ui.mount({ ...PANE, props: propsAt(0) })
  const restingTop = async () => {
    const holds = (b: { children?: unknown[] }) =>
      (b.children ?? []).some(k => (k as { props?: { key?: string } } | null)?.props?.key === FOCUS_REST_KEY)
    return (await pane.findAll({ type: 'Box' })).find(holds)?.props.top
  }
  expect(await restingTop()).toBe(0)
  for (const offset of [7, 9]) {
    await pane.redraw(propsAt(offset))
    expect(await restingTop()).toBe(offset)
  }
})

for (const surface of ['terminal', 'desktop'] as const)
  test(`Asks and Finds in the ${surface} draw a heading only for a section with rows`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.surfaces = [surface]
    w.paneState = { isShown: true, isFocused: true }
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: 69 } })
    const record = (input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__inbox__record', ...input } as never)
    const headings = async () => {
      await clock.settle()
      const texts = (await pane.findAll({ type: 'Text' })).map(t => t.text.trim())
      return texts.filter(t => /^(Questions|Tasks|Issues|Opportunities|No open \w+)$/.test(t))
    }

    await record({ kind: 'task', ask: 'Wake the test phone' })
    expect(await headings()).toEqual(['Tasks'])
    await record({ kind: 'question', ask: 'Node or Python?', options: ['Node', 'Python'] })
    expect(await headings()).toEqual(['Questions', 'Tasks'])

    const finding = { kind: 'finding', detail: 'It names the old command.' }
    await record({ ...finding, finding_kind: 'opportunity', title: 'The README could name the flag' })
    if (surface === 'terminal') await pane.press({ key: 'tab-findings' })
    else {
      const { tabs, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
      const before = tabs.slice(
        0,
        tabs.findIndex(t => t.id === 'findings'),
      )
      const x = before.reduce((sum, t) => sum + t.width + gap, 0) + 1
      await click(pane, { x, y: 1, in: 'tabs' })
    }
    expect(await headings()).toEqual(['Opportunities'])
  })
