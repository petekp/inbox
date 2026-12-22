import { expect, test } from 'bun:test'

import { PANEL_LABEL, PANEL_OPENED_LABEL, PANEL_REQUEST_LABEL } from '../../core/remote/herdr-labels'
import { splitPaneOf } from '../src/follow'
import { answerPanelRequests, CLAIM_HOLD_MS, RETRY_MS, SPLIT_WAIT_MS } from '../src/panel-requests'
import type { PanelRequestCalls } from '../src/panel-requests'

type Labels = Record<string, string>
type Terminal = { address: string; state: string; labels: Labels }
type Pane = { pane: string; tab: string; terminal: string | null; mod?: string }

const TICK_MS = 2_000

function world(terminals: Terminal[], panes: Pane[], machine: string | null = null) {
  return {
    terminals,
    panes,
    machines: [
      { name: null as string | null, layout: 'ready' },
      ...(machine ? [{ name: machine, layout: 'ready' }] : []),
    ],
    splits: [] as Record<string, unknown>[],
    isHcDown: false,
    labelFailures: {} as Record<string, number>,
    runFailures: 0,
  }
}

type World = ReturnType<typeof world>

function appIn(w: World, shared = new Map<string, unknown>()) {
  const calls: PanelRequestCalls = {
    terminals: () => w.terminals,
    panes: () => w.panes,
    machines: () => w.machines,
    shared: key => shared.get(key),
    setShared: (key, value) => shared.set(key, value),
    run: (name, args) => {
      if (w.runFailures > 0 && w.runFailures--) throw new Error('the machine is not ready')
      if (name === 'pane.split' && args) w.splits.push(args)
      return null
    },
    hc: async ([, address, pair = '']) => {
      if (w.isHcDown) throw new Error('hc did not answer')
      const labels = w.terminals.find(t => t.address === address)?.labels
      const [name = '', value = ''] = pair.split('=')
      const failuresLeft = w.labelFailures[name] ?? 0
      if (failuresLeft > 0) {
        w.labelFailures[name] = failuresLeft - 1
        throw new Error(`hc could not set ${name}`)
      }
      if (labels && value) labels[name] = value
      else if (labels) delete labels[name]
      return null
    },
  }
  return (now: number) => answerPanelRequests(calls, now)
}

async function ticks(apps: ((now: number) => Promise<void>)[], from: number, to: number) {
  for (let now = from; now <= to; now += TICK_MS) for (const app of apps) await app(now)
}

const asking = (address: string, id: string, more: Labels = {}): Terminal => ({
  address,
  state: 'live',
  labels: { 'fleet.domain': 'inbox', [PANEL_REQUEST_LABEL]: id, ...more },
})
const terminalPane = (pane: string, terminal: string, tab = 'tab1'): Pane => ({ pane, tab, terminal })
const inboxPane = (pane: string, tab = 'tab1'): Pane => ({ pane, tab, terminal: null, mod: 'inbox' })
const answerOf = (w: World, address: string) => {
  const labels = w.terminals.find(t => t.address === address)?.labels ?? {}
  return { panel: labels[PANEL_LABEL], opened: labels[PANEL_OPENED_LABEL], claim: labels['inbox.panel-claim'] }
}
const SPLIT_AT = TICK_MS + CLAIM_HOLD_MS

test('a request splits one panel beside its terminal and answers with the new pane once it shows', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  expect(w.splits).toEqual([{ direction: 'right', pane: 'p1', mod: 'inbox', props: { beside: 't1' } }])
  expect(answerOf(w, 't1').opened).toBeUndefined()

  w.panes = [...w.panes, inboxPane('p2')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 10 * TICK_MS)
  expect(answerOf(w, 't1')).toEqual({ panel: 'p2', opened: 'a1', claim: undefined })
  expect(w.splits).toHaveLength(1)
})

test('a request the look answered never opens a panel again after the person closes it', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  w.panes = [...w.panes, inboxPane('p2')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 2 * TICK_MS)
  w.panes = [terminalPane('p1', 't1')]
  delete w.terminals[0]!.labels[PANEL_OPENED_LABEL]
  await ticks([app], SPLIT_AT + 3 * TICK_MS, SPLIT_AT + RETRY_MS * 4)
  expect(w.splits).toHaveLength(1)

  w.terminals[0]!.labels[PANEL_REQUEST_LABEL] = 'b2'
  await ticks([app], SPLIT_AT + RETRY_MS * 5, SPLIT_AT + RETRY_MS * 5 + SPLIT_AT)
  expect(w.splits).toHaveLength(2)
})

test('a terminal whose panel is open in its tab gets only the answer, and a label naming a pane in another tab does not count', async () => {
  const open = world([asking('t1', 'a1', { [PANEL_LABEL]: 'p2' })], [terminalPane('p1', 't1'), inboxPane('p2')])
  await ticks([appIn(open)], 0, SPLIT_AT)
  expect(open.splits).toEqual([])
  expect(answerOf(open, 't1')).toEqual({ panel: 'p2', opened: 'a1', claim: undefined })

  const stale = world(
    [asking('t1', 'a1', { [PANEL_LABEL]: 'p5' })],
    [terminalPane('p1', 't1'), inboxPane('p5', 'tab2')],
  )
  await ticks([appIn(stale)], 0, SPLIT_AT)
  expect(stale.splits).toHaveLength(1)
  expect(answerOf(stale, 't1').opened).toBeUndefined()
})

test('a request waits while its machine is not ready', async () => {
  const w = world([asking('m2/t7', 'a1')], [terminalPane('m2/p1', 'm2/t7', 'm2/tab1')], 'm2')
  w.machines = [
    { name: null, layout: 'ready' },
    { name: 'm2', layout: 'loading' },
  ]
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT * 2)
  expect(w.splits).toEqual([])
  expect(answerOf(w, 'm2/t7').claim).toBeUndefined()

  w.machines = [
    { name: null, layout: 'ready' },
    { name: 'm2', layout: 'ready' },
  ]
  await ticks([app], SPLIT_AT * 3, SPLIT_AT * 4)
  expect(w.splits).toHaveLength(1)
})

test('a terminal without fleet.domain is ignored', async () => {
  const w = world(
    [{ address: 't1', state: 'live', labels: { [PANEL_REQUEST_LABEL]: 'a1' } }],
    [terminalPane('p1', 't1')],
  )
  await ticks([appIn(w)], 0, SPLIT_AT * 2)
  expect(w.splits).toEqual([])
  expect(w.terminals[0]!.labels).toEqual({ [PANEL_REQUEST_LABEL]: 'a1' })
})

test('a terminal on another machine gets its panel split on that machine, labelled with the pane as that machine names it', async () => {
  const w = world([asking('m2/t7', 'a1')], [terminalPane('m2/p1', 'm2/t7', 'm2/tab1')], 'm2')
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  expect(w.splits).toEqual([{ direction: 'right', pane: 'm2/p1', mod: 'inbox', props: { beside: 'm2/t7' } }])

  w.panes = [...w.panes, inboxPane('m2/p9', 'm2/tab1')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 2 * TICK_MS)
  expect(answerOf(w, 'm2/t7')).toEqual({ panel: 'p9', opened: 'a1', claim: undefined })
  expect(splitPaneOf('m2/t7', w.panes, w.terminals)).toBe('m2/p9')
})

test('two copies of the look in one app split one panel', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const shared = new Map<string, unknown>()
  const [first, second] = [appIn(w, shared), appIn(w, shared)]
  for (let now = 0; now <= SPLIT_AT * 2; now += TICK_MS) await Promise.all([first(now), second(now)])
  expect(w.splits).toHaveLength(1)
})

test('two Herdr apps that see the same terminal split one panel', async () => {
  const w = world([asking('m2/t7', 'a1')], [terminalPane('m2/p1', 'm2/t7', 'm2/tab1')], 'm2')
  const apps = [appIn(w), appIn(w)]
  await ticks(apps, 0, SPLIT_AT * 2)
  expect(w.splits).toHaveLength(1)

  w.panes = [...w.panes, inboxPane('m2/p9', 'm2/tab1')]
  await ticks(apps, SPLIT_AT * 3, SPLIT_AT * 4)
  expect(answerOf(w, 'm2/t7')).toEqual({ panel: 'p9', opened: 'a1', claim: undefined })
  expect(w.splits).toHaveLength(1)
})

test('two terminals in one tab each get the panel split for them', async () => {
  const w = world([asking('t1', 'a1'), asking('t2', 'b2')], [terminalPane('p1', 't1'), terminalPane('p2', 't2')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  expect(w.splits.map(s => s.pane)).toEqual(['p1'])

  w.panes = [...w.panes, inboxPane('p3')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 2 * TICK_MS)
  expect(w.splits.map(s => s.pane)).toEqual(['p1', 'p2'])
  w.panes = [...w.panes, inboxPane('p4')]
  await ticks([app], SPLIT_AT + 3 * TICK_MS, SPLIT_AT + 4 * TICK_MS)
  expect([answerOf(w, 't1').panel, answerOf(w, 't2').panel]).toEqual(['p3', 'p4'])
})

test('an answer that could not be labelled is labelled again once hc answers', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  w.isHcDown = true
  w.panes = [...w.panes, inboxPane('p2')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 2 * TICK_MS)
  expect(answerOf(w, 't1').opened).toBeUndefined()

  w.isHcDown = false
  await ticks([app], SPLIT_AT + 3 * TICK_MS, SPLIT_AT + RETRY_MS + 4 * TICK_MS)
  expect(answerOf(w, 't1')).toMatchObject({ panel: 'p2', opened: 'a1' })
  expect(w.splits).toHaveLength(1)
})

test('an answer whose panel label failed while its opened label landed is labelled again, and a later request finds that panel', async () => {
  const requesting = asking('t1', 'a1')
  const w = world([requesting], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  w.labelFailures[PANEL_LABEL] = 1
  w.panes = [...w.panes, inboxPane('p2')]
  await ticks([app], SPLIT_AT + TICK_MS, SPLIT_AT + 2 * TICK_MS)
  expect(answerOf(w, 't1')).toMatchObject({ panel: undefined, opened: 'a1' })

  await ticks([app], SPLIT_AT + 3 * TICK_MS, SPLIT_AT + RETRY_MS + 4 * TICK_MS)
  expect(answerOf(w, 't1')).toMatchObject({ panel: 'p2', opened: 'a1' })

  requesting.labels[PANEL_REQUEST_LABEL] = 'b2'
  await ticks([app], SPLIT_AT + RETRY_MS * 2, SPLIT_AT + RETRY_MS * 2 + SPLIT_AT)
  expect(answerOf(w, 't1').opened).toBe('b2')
  expect(w.splits).toHaveLength(1)
})

test('a terminal missing for a moment while its split waits is not split again', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT)
  const listed = w.terminals
  w.terminals = []
  await app(SPLIT_AT + TICK_MS)
  w.terminals = listed
  await ticks([app], SPLIT_AT + 2 * TICK_MS, SPLIT_AT + 10 * TICK_MS)
  expect(w.splits).toHaveLength(1)
})

test('a split Herdr refuses does not stop the next request, and is not sent again', async () => {
  const w = world(
    [asking('t1', 'a1'), asking('t2', 'b2')],
    [terminalPane('p1', 't1'), terminalPane('p2', 't2', 'tab2')],
  )
  w.runFailures = 1
  await ticks([appIn(w)], 0, SPLIT_AT + SPLIT_WAIT_MS * 2)
  expect(w.splits.map(s => s.pane)).toEqual(['p2'])
})

test('a split whose panel never shows is left unanswered and not sent again', async () => {
  const w = world([asking('t1', 'a1')], [terminalPane('p1', 't1')])
  const app = appIn(w)
  await ticks([app], 0, SPLIT_AT + SPLIT_WAIT_MS + TICK_MS)
  w.panes = [...w.panes, inboxPane('p2')]
  await ticks([app], SPLIT_AT + SPLIT_WAIT_MS + 2 * TICK_MS, SPLIT_AT + SPLIT_WAIT_MS + 6 * TICK_MS)
  expect(w.splits).toHaveLength(1)
  expect(answerOf(w, 't1').opened).toBeUndefined()
})
