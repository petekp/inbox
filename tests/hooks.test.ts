import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { LinksProps } from '../hooks/pane/links-client'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { demoView } from '../core/view/demo'
import { emptySession } from '../core/view/session-files'
import { checkActions, prBlockActions, threadActions } from '../core/view/pr-tab'
import { prCheckId, prThreadId, threadSentIn } from '../core/view/pr-rows'
import { blockingChecks } from '../core/domain/pr-checks'
import { waitingThreads } from '../core/domain/prs'
import { PRESS_GUARD_MS, SETTLED_MS } from '../core/view/timing'
import { inboxView, perTurnStatus } from '../core/view/view'
import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { OPENS_MARK } from '../core/view/marks'
import { sessionView } from '../core/view/session-view'
import { rowKeyPlan } from '../core/view/action-plan'
import { stepsKeyRows } from '../core/view/steps-keys'
import { shownTabs } from '../core/view/tabs'
import { world } from './hooks-world'
import { click, CLICK_REGION_COLUMNS, PANE, openTitle } from './hooks-helpers'

const inOrder = (drawn: string[], plan: string[]) => {
  let at = 0
  for (const label of plan) {
    at = drawn.indexOf(label, at)
    if (at === -1) return false
    at++
  }
  return true
}

test('no two buttons on a row share a hotkey, for every row kind in the demo', async () => {
  const { ledger, lastActions, notes, turns, prViews } = demoView(1_000_000, 'Claude')
  const view = inboxView({
    ledger,
    lastActions,
    sent: [],
    notes,
    turns,
    sessionPrs: NO_SESSION_PRS,
    settleWindowMs: SETTLED_MS,
    status: perTurnStatus({ is: 'fresh' }),
    replies: {},
    discarded: {},
    shownSince: 1_000_000,
    lastTypedMessageAt: null,
    listInput: null,
    now: 1_000_000,
  })
  const itemRows = [...view.needsYou.questions, ...view.needsYou.tasks, ...view.findings.rows].map(row => {
    const { options, keys, more } = rowKeyPlan(row, true)
    return {
      id: row.id,
      type: row.type,
      hotkeys: [...options, ...keys, ...more].flatMap(k => ('hotkey' in k && k.hotkey !== undefined ? [k.hotkey] : [])),
    }
  })
  const isSent = threadSentIn(lastActions)
  const presses = { lastActions, turns, now: 1_000_000 }
  const prRows = Object.values(prViews.views).flatMap(pr => [
    {
      id: `PR #${pr.number}`,
      actions: prBlockActions(pr, isSent, prViews.branchRef, presses, { is: 'fresh' }).actions,
    },
    ...waitingThreads(pr).map(t => ({ id: prThreadId(pr, t), actions: threadActions(pr, t, presses).actions })),
    ...blockingChecks(pr).map(c => ({ id: prCheckId(pr, c), actions: checkActions(pr, c, presses).actions })),
  ])
  const rows = [
    ...itemRows,
    ...prRows.map(r => ({ id: r.id, hotkeys: r.actions.flatMap(a => (a.hotkey ? [a.hotkey] : [])) })),
  ]
  expect(new Set(itemRows.map(r => r.type))).toEqual(new Set(['question', 'task', 'finding']))
  expect(prRows.length).toBeGreaterThan(1)
  for (const row of rows) expect(row.hotkeys, row.id).toEqual([...new Set(row.hotkeys)])
})

test('every row in the demo, on every tab, draws its plan’s buttons in the plan’s order in the terminal and desktop looks, under the four tabs', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: 'demo' } as never)

  const { ledger, lastActions, notes, turns, prViews } = demoView(1_000_000, 'Claude')
  const view = inboxView({
    ledger,
    lastActions,
    sent: [],
    notes,
    turns,
    sessionPrs: NO_SESSION_PRS,
    settleWindowMs: SETTLED_MS,
    status: perTurnStatus({ is: 'fresh' }),
    now: 1_000_000,
    replies: {},
    discarded: {},
    shownSince: 1_000_000,
    lastTypedMessageAt: null,
    listInput: null,
  })
  const TITLE_START = 20
  const expectedLabels = (row: (typeof view.findings.rows)[number]) => {
    const { options, keys, more } = rowKeyPlan(row, true)
    return [
      ...options.map(o => o.action.label),
      ...[...keys, ...more].flatMap(k => {
        if (k.slot === 'retry') return ['Try again']
        if (k.slot === 'allOptions') return []
        return [k.action.label]
      }),
    ]
  }
  const tabs = [
    {
      id: 'needsYou',
      rows: [...view.needsYou.questions, ...view.needsYou.tasks].filter(r => r.state.is !== 'settled'),
    },
    { id: 'findings', rows: view.findings.rows.filter(r => r.state.is !== 'settled') },
  ] as const
  expect(tabs.map(t => t.rows.length > 0)).toEqual([true, true])

  for (const look of ['terminal', 'desktop'] as const) {
    const pane =
      look === 'terminal'
        ? await $.ui.mount(PANE)
        : await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 120 } })
    const drawnTabs =
      look === 'terminal'
        ? (await pane.findAll({ type: 'Button' }))
            .filter(b => (b.key ?? '').startsWith('tab-key-'))
            .map(b => [(b.key ?? '').slice('tab-key-'.length), b.props.hotkey])
        : ((await pane.find({ key: 'tabs' }))?.props.props as TabsProps).tabs.map(t => [t.id, undefined])
    expect(drawnTabs, `${look} tabs`).toEqual(shownTabs().map(t => [t.id, look === 'terminal' ? t.hotkey : undefined]))
    const drawn = async () => {
      const links = (await pane.findAll({ type: 'Client' })).flatMap(
        c => (c.props.props as Partial<LinksProps>).links ?? [],
      )
      const clean = (label: string) =>
        label
          .replace(/^\p{L}: /u, '')
          .replace(/^[^\p{L}\p{N}]+/u, '')
          .replace(/ \(recommended\)$/, '')
          .replace(OPENS_MARK, '')
          .trim()
      const buttons = (await pane.findAll({ type: 'Button' }))
        .filter(b => !(b.key ?? '').endsWith('-key'))
        .map(b => ({ key: b.key ?? '', label: clean(b.text) }))
      const controls = [...buttons.map(b => b.label), ...links.map(l => clean(l.label))]
      const open = await openTitle(pane)
      const texts = [...(await pane.findAll({ type: 'Text' })).map(t => t.text ?? ''), ...(open ? [open.title] : [])]
      return { buttons, controls, texts }
    }
    const sideBySideRows: string[] = []
    for (const tab of tabs) {
      if (look === 'terminal') {
        if (await pane.find({ key: `tab-${tab.id}` })) await pane.press({ key: `tab-${tab.id}` })
      } else {
        const { tabs: bar, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
        const x = bar
          .slice(
            0,
            bar.findIndex(t => t.id === tab.id),
          )
          .reduce((sum, t) => sum + t.width + gap, 0)
        await click(pane, { x, y: 1, in: 'tabs' })
      }
      await clock.settle()
      for (const row of tab.rows) {
        await clock.advance(PRESS_GUARD_MS)
        if (look === 'terminal' && (await pane.find({ key: `select-${row.id}` }))) {
          await pane.press({ key: `select-${row.id}` })
        } else if (look === 'terminal' && (await pane.find({ key: `title-${row.id}` }))) {
          await pane.press({ key: `title-${row.id}` })
        } else if (look === 'desktop' && (await pane.find({ key: `select-${row.id}` }))) {
          await click(pane, { x: 0, y: 0, in: `select-${row.id}` })
        }
        if (await pane.find({ key: `all-options-${row.id}` })) await pane.press({ key: `all-options-${row.id}` })
        await clock.settle()
        const { controls, texts } = await drawn()
        const isTitleDrawn = [...controls, ...texts].some(t =>
          t.includes(row.state.is === 'open' ? row.title : row.title.slice(0, TITLE_START)),
        )
        expect(isTitleDrawn, `${look} ${tab.id} row ${row.id} draws its title`).toBe(true)
        if (row.state.is !== 'open') continue
        expect(inOrder(controls, expectedLabels(row)), `${look} ${tab.id} row ${row.id}: ${controls.join(', ')}`).toBe(
          true,
        )
        if (await pane.find({ key: 'options' })) sideBySideRows.push(row.id)
      }
    }
    expect(sideBySideRows.length, `${look} rows drawing their answers side by side`).toBeGreaterThan(0)
    expect(sideBySideRows, `${look} rows drawing their answers side by side`).toEqual(
      tabs.flatMap(t => t.rows.filter(r => r.state.is === 'open' && rowKeyPlan(r, true).answerRow).map(r => r.id)),
    )
    if (look === 'terminal') await pane.press({ key: 'tab-prs' })
    else {
      const { tabs: bar, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
      const x = bar
        .slice(
          0,
          bar.findIndex(t => t.id === 'prs'),
        )
        .reduce((sum, t) => sum + t.width + gap, 0)
      await click(pane, { x, y: 1, in: 'tabs' })
    }
    await clock.settle()
    const prs = Object.values(prViews.views).filter(pr => ledger.prs.includes(pr.ref))
    const isSent = threadSentIn(lastActions)
    const presses = { lastActions, turns, now: 1_000_000 }
    for (const pr of prs) {
      const labels = prBlockActions(pr, isSent, prViews.branchRef, presses, { is: 'fresh' }).actions.map(a => a.label)
      const { buttons } = await drawn()
      expect(
        buttons.filter(b => b.key.endsWith(`-${pr.ref}`)).map(b => b.label),
        `${look} PR #${pr.number}`,
      ).toEqual(labels)
    }
    const prRows = prs.flatMap(pr => [
      ...waitingThreads(pr).map(t => ({
        id: prThreadId(pr, t),
        labels: threadActions(pr, t, presses).actions,
        url: t.reply?.url || t.url,
      })),
      ...blockingChecks(pr).map(c => ({
        id: prCheckId(pr, c),
        labels: checkActions(pr, c, presses).actions,
        url: null,
      })),
    ])
    expect(prRows.length).toBeGreaterThan(1)
    for (const row of prRows) {
      await clock.advance(PRESS_GUARD_MS)
      const selectKey = look === 'terminal' ? `title-${row.id}` : `select-${row.id}`
      if (await pane.find({ key: selectKey })) {
        if (look === 'terminal') await pane.press({ key: selectKey })
        else await click(pane, { x: 0, y: 0, in: selectKey })
        await clock.settle()
      }
      expect(await pane.find({ key: `collapse-${row.id}` }), `${look} opens ${row.id}`).toBeDefined()
      const { controls } = await drawn()
      const labels = [...row.labels.filter(a => !a.isFollowUp), ...row.labels.filter(a => a.isFollowUp)].map(
        a => a.label,
      )
      expect(inOrder(controls, labels), `${look} ${row.id}: ${controls.join(', ')}`).toBe(true)
      const links = (await pane.findAll({ type: 'Link' })).map(l => l.props.href)
      expect(links, `${look} ${row.id} links`).toEqual(look === 'desktop' && row.url ? [row.url] : [])
    }

    if (look === 'terminal') await pane.press({ key: 'tab-overview' })
    else {
      const { tabs: bar, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
      const x = bar
        .slice(
          0,
          bar.findIndex(t => t.id === 'overview'),
        )
        .reduce((sum, t) => sum + t.width + gap, 0)
      await click(pane, { x, y: 1, in: 'tabs' })
    }
    await clock.settle()
    const targets = stepsKeyRows(
      sessionView({ ...emptySession(), ledger, prViews }, 1_000_000, SETTLED_MS),
      () => false,
      true,
    )
    const isNumber = (action: string) => action === 'pr-open'
    const planned = targets.flatMap(t =>
      t.keys
        .filter(k => k.press.action !== 'toggle-fold' && !(isNumber(k.press.action) && look === 'desktop'))
        .map(k => `${t.id} ${isNumber(k.press.action) ? t.id.split('#').at(-1) : k.label}`),
    )
    const numbers = targets.flatMap(t => t.keys.filter(k => isNumber(k.press.action)).map(() => t.id))
    expect(numbers.length, 'the demo’s Status has PR numbers').toBeGreaterThan(1)
    if (look === 'desktop')
      for (const id of numbers) {
        const key = `links-number-${id}`
        await click(pane, { x: CLICK_REGION_COLUMNS - 2, y: 0, in: key })
        await clock.settle()
        const { links } = (await pane.find({ key }))?.props.props as LinksProps
        expect(links[0]?.label, `desktop number of ${id}, pressed`).toBe(`#${id.split('#').at(-1)} ✓`)
      }
    expect(planned, 'the demo’s Status has rows with buttons').not.toEqual([])
    const targetOf = new Map<string, string>(targets.flatMap(t => t.keys.map(k => [`${k.press.action}-${t.id}`, t.id])))
    const statusButtons = (await drawn()).buttons
      .filter(b => targetOf.has(b.key))
      .map(b => `${targetOf.get(b.key)} ${b.label}`)
    expect(statusButtons, `${look} Status buttons`).toEqual(planned)
    const [ask] = targets.flatMap(({ id, keys }) =>
      keys.flatMap(({ press }) =>
        press.action === 'show-row' && press.tab === 'needsYou' ? [{ id, opens: press.id }] : [],
      ),
    )
    await pane.press({ key: `show-row-${ask?.id}` })
    await clock.settle()
    expect(await pane.find({ key: 'goal-heading' }), `${look} View leaves the Status`).toBeUndefined()
    expect(await pane.find({ key: `view-${ask?.opens}` }), `${look} View selects the ask it names`).toBeDefined()
  }
})
