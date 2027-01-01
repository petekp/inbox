import { NO_WAIT } from './host-tasks'
import { expect, spyOn, test } from 'bun:test'

import { HERDR_FORMAT } from '../../core/remote/herdr'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { bannerBlocks, degradedBanners } from '../src/draw-scoped-tree'
import type { Followed } from '../src/follow'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { screenOf } from '../src/screen'
import { demoEnvelopeText, lookPresses, uiOn } from './fixtures'
import { framesOf } from './frames'
import { allOf, openPanel, setExtraTerminals } from './gpui-stand-in'

const now = 1_700_000_000_000
const TOO_LARGE = new Error('herdr.readTextFile: Text file exceeds 1 MiB')
const DENIED = new Error('EACCES: permission denied')
const NO_ROUTE = new Error('no route')
const NEWER = JSON.stringify({ format: HERDR_FORMAT + 1 })

type File = string | Error
type Agent = { name: string; file: File; was?: File; app?: string; machine?: string; appHome?: string }

function placesOver(files: Map<string, File>) {
  const io = {
    now: () => now,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const readTextFile = async (path: string) => {
    const file = files.get(path.split('/').at(-1) ?? '') ?? null
    if (file instanceof Error) throw file
    return file
  }
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile,
    writeTextFile: async () => null,
    exec: async (_command: string, args: string[]) => {
      const file = files.get(args.at(-1)?.split('/').at(-1) ?? '')
      if (file === NO_ROUTE) throw file
      const isDenied = file === DENIED
      return isDenied
        ? { code: 1, stdout: '', stderr: 'cksum: Permission denied' }
        : { code: 0, stdout: '1 2', stderr: '' }
    },
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  return placesOn(calls, io, () => io)
}

async function noticesOf(agents: readonly Agent[]) {
  const files = new Map(agents.map((a, n) => [`s${n}.json`, a.was ?? a.file]))
  const provider = new HerdrProvider(placesOver(files))
  const terminals = agents.map((a, n) => ({
    address: a.machine ? `${a.machine}/t${n}` : `t${n}`,
    labels: { [HOME_LABEL]: a.appHome ?? '/app', [SESSION_LABEL]: `s${n}`, 'inbox.title': a.name },
    program: { name: 'Agent', shell: false },
    state: 'live',
    report: { app: a.app ?? 'claude-code' },
  }))
  provider.syncTerminals(terminals, now)
  await provider.refresh(NO_WAIT, false, now)
  agents.forEach((a, n) => files.set(`s${n}.json`, a.file))
  await provider.refresh(NO_WAIT, false, now)
  const list = provider.list(now)
  const view = buildScopedView({
    summaries: list.summaries,
    scope: { kind: 'all' },
    degradedSources: list.degraded,
    unreadSessionKeys: list.unread,
  })
  return degradedBanners(view)
}

const bannersOf = async (agents: readonly Agent[]) => (await noticesOf(agents)).map(b => `${b.lead} ${b.body}`)

const CAUSES: [string, Omit<Agent, 'name'>, string, string][] = [
  ['over the size Herdr reads', { file: TOO_LARGE }, 'too large', '"/inbox here"'],
  ['over that size on another machine', { file: TOO_LARGE, machine: 'box' }, 'too large', '"/inbox here"'],
  ['in a newer format', { file: NEWER }, 'too old', 'Update the inbox'],
  ['cut off', { file: '{"format":1, "sess' }, 'damaged', 'Send its agent a message'],
  ['that holds no session', { file: '[]' }, 'damaged', 'Send its agent a message'],
  ['Herdr cannot read', { file: DENIED }, "couldn't read", 'keeps trying'],
  ['another machine cannot read', { file: DENIED, machine: 'box' }, "couldn't read", 'keeps trying'],
  ['on a Windows machine', { file: NEWER, machine: 'box', appHome: 'D:\\herdr' }, 'from this computer', 'Windows'],
]

for (const [what, agent, says, does] of CAUSES)
  test(`the notice for a file ${what} names the session, what is wrong and what to do, with no raw error`, async () => {
    const [notice, ...others] = await bannersOf([{ name: 'Fix login', ...agent }])
    expect(others).toEqual([])
    expect(notice).toContain('"Fix login"')
    expect(notice).toContain(says)
    expect(notice).toContain(does)
    expect(notice).not.toMatch(/Error|MiB|format|JSON|EACCES/)
  })

test('several causes at once each get their own notice, and only a newer format asks for an update', async () => {
  const notices = await bannersOf([
    { name: 'Big one', file: TOO_LARGE },
    { name: 'New one', file: NEWER },
    { name: 'Broken one', file: '[]' },
    { name: 'Lost one', file: new Error('no route'), machine: 'box' },
  ])
  expect(notices).toHaveLength(4)
  const about = (text: string) => notices.filter(n => n.includes(text))
  expect(about("Can't reach box")).toHaveLength(1)
  expect(about('"Big one"')).toHaveLength(1)
  expect(about('"Broken one"')).toHaveLength(1)
  expect(about('Update the inbox')).toEqual(about('"New one"'))
})

const WAITING = demoEnvelopeText()
const NOTHING_OPEN = JSON.stringify({ ...JSON.parse(WAITING), session: emptySession() })

test('a session with nothing open when it was last read gets no notice while it cannot be read', async () => {
  expect(
    await bannersOf([
      { name: 'Quiet here', was: NOTHING_OPEN, file: DENIED },
      { name: 'Quiet there', was: NOTHING_OPEN, file: NO_ROUTE, machine: 'box' },
    ]),
  ).toEqual([])

  const notices = await bannersOf([
    { name: 'Quiet there', was: NOTHING_OPEN, file: NO_ROUTE, machine: 'attic' },
    { name: 'Asks there', was: WAITING, file: NO_ROUTE, machine: 'box' },
    { name: 'Quiet here', was: NOTHING_OPEN, file: DENIED },
    { name: 'Asks here', was: WAITING, file: DENIED },
  ])
  expect(notices).toHaveLength(2)
  expect(notices.filter(n => n.includes("Can't reach box."))).toHaveLength(1)
  expect(notices.filter(n => n.includes('"Asks here"'))).toHaveLength(1)
  expect(notices.join(' ')).not.toMatch(/Quiet|attic/)
})

test('a session whose agent wrote a file this panel cannot read gets a notice, whatever it last listed', async () => {
  const notices = await bannersOf([{ name: 'Moved on', was: NOTHING_OPEN, file: NEWER }])
  expect(notices).toHaveLength(1)
  expect(notices[0]).toContain('"Moved on"')
})

test('sessions with the same cause share a notice, which names three at most', async () => {
  const names = (count: number) => ['A', 'B', 'C', 'D', 'E'].slice(0, count).map(name => ({ name, file: NEWER }))
  expect((await bannersOf(names(2)))[0]).toContain('"A" and "B"')
  expect((await bannersOf(names(3)))[0]).toContain('"A", "B" and "C"')
  expect((await bannersOf(names(5)))[0]).toContain('"A", "B" and 3 more')
  const start = Date.now()
  let ticks = 0
  const clock = spyOn(Date, 'now').mockImplementation(() => start + ticks++)
  try {
    expect((await bannersOf(names(5)))[0]).toContain('"A", "B" and 3 more')
  } finally {
    clock.mockRestore()
  }
})

test('only an agent with an inbox in its own terminal is offered /inbox here', async () => {
  const offers = async (app: string) =>
    (await bannersOf([{ name: 'Fix login', file: TOO_LARGE, app }]))[0]?.includes('/inbox')
  expect(await offers('claude-code')).toBe(true)
  expect(await offers('omp')).toBe(true)
  expect(await offers('codex')).toBe(false)
  expect(await offers('antigravity')).toBe(false)
})

const session = (agent: string | null, machine: string | null, appHome: string | null) =>
  ({ is: 'session', terminal: 't0', sessionId: 's0', machine, appHome, agent }) satisfies Followed

for (const [what, { file, machine = null, appHome = null }, , does] of CAUSES)
  test(`the panel of a session with a file ${what} says what to do, with no raw error`, async () => {
    const read = await placesOver(new Map([['s0.json', file]]))(machine, appHome ?? '/app').read('s0', NO_WAIT)
    if (read.is === 'unchanged' || read.is === 'unreachable') throw new Error(`read as ${read.is}`)
    const screen = screenOf(session('Claude', machine, appHome), read, uiOn('needsYou'), lookPresses(null))
    const text = screen.is === 'message' ? `${screen.message.title} ${screen.message.hint}` : ''
    expect(text).toContain(does.replace('its agent', 'the agent'))
    expect(text).not.toMatch(/Error|MiB|format|JSON|EACCES/)
  })

test('the panel of a too large Codex session offers no /inbox, and a whole file draws the inbox', async () => {
  const large = screenOf(session('Codex', null, null), { is: 'too-large' }, uiOn('needsYou'), lookPresses(null))
  expect(JSON.stringify(large)).not.toContain('/inbox')
  const read = await placesOver(new Map([['s0.json', demoEnvelopeText()]]))(null).read('s0', NO_WAIT)
  if (read.is !== 'read') throw new Error(`read as ${read.is}`)
  expect(screenOf(session('Claude', null, null), read, uiOn('needsYou'), lookPresses(read)).is).toBe('inbox')
})

const large = { name: 'Billing export', file: TOO_LARGE }
const codex = { name: 'Search index', file: TOO_LARGE, app: 'codex' }

async function changeOf(from: readonly Agent[], to: readonly Agent[]) {
  const page = async (agents: readonly Agent[]) => bannerBlocks(await noticesOf(agents))
  const { shown, cuts } = framesOf(
    [
      [0, await page(from)],
      [400, await page(to)],
    ],
    1800,
  )
  return { shown: shown.filter(s => s.at >= 400), cuts: cuts.filter(c => c.at >= 400) }
}

test('a notice keeps showing once and whole while one above it leaves or arrives', async () => {
  const lost = { name: 'Lost one', file: new Error('no route'), machine: 'box' }
  const alone = [large, codex]
  const below = [lost, large, codex]
  for (const [from, to] of [
    [below, alone],
    [alone, below],
  ] as const) {
    const { shown, cuts } = await changeOf(from, to)
    for (const name of ['"Billing export"', '"Search index"']) {
      const leads = shown.filter(s => s.text.includes(name))
      expect(leads.length).toBeGreaterThan(0)
      expect(new Set(leads.map(s => s.at)).size).toBe(leads.length)
      expect(leads.filter(s => s.opacity < 1)).toEqual([])
    }
    expect(cuts).toEqual([])
  }
})

test('a notice whose text grows by a line has no line cut while its box grows', async () => {
  const more = ['Checkout total', 'Mobile layout'].map(name => ({ name, file: TOO_LARGE }))
  const { shown, cuts } = await changeOf([large, codex], [large, ...more, codex])
  expect(shown.some(s => s.text.includes('"Mobile layout"') && s.opacity === 1)).toBe(true)
  expect(cuts).toEqual([])
})

test('a notice about an unreadable session on its coordinator’s page scrolls with the rows, so the footer keeps its place', async () => {
  const panel = await openPanel()
  setExtraTerminals([
    {
      address: 't4',
      labels: {
        [SESSION_LABEL]: 's-child-coord',
        'fleet.parent': 't1',
        'fleet.role': 'coordinator',
        'inbox.title': 'Child Coord',
      },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
  ])
  panel.paint()
  await panel.settle()
  const root = panel.paint()
  const list = allOf(root).find(n => n.scroll !== null)
  if (!list) throw new Error('Missing list')
  const isNotice = (n: { text: string | null }) => n.text?.includes('"Child Coord" is damaged') === true
  expect(allOf(root).filter(isNotice)).toHaveLength(1)
  expect(allOf(list).filter(isNotice)).toHaveLength(1)
  setExtraTerminals([])
})
