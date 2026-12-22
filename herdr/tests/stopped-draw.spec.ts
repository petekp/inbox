import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { rowVersion } from '../../core/domain/preconditions'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import type { Item, Session } from '../../types'
import { SessionPage } from '../src/session-page'
import { toAll } from './agents'
import { NOW } from './fixtures'
import {
  allOf,
  elements,
  focusTerminal,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  typeIn,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

const SHARES_PAINTED = [0, 0.25, 0.5, 0.75, 0.95, 1]
const SESSION = 'herdr:local:s1'
const PAGES: { name: string; on: 'session' | 'all' | 'group'; idOf: (row: string) => string }[] = [
  { name: "a session's page", on: 'session', idOf: row => row },
  { name: 'the All page', on: 'all', idOf: row => `scoped:${SESSION}/${row}` },
  { name: 'a Group tab', on: 'group', idOf: row => `scoped:${SESSION}/${row}` },
]

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
})
afterEach(() => {
  elements.stopAt = Infinity
  setExtraTerminals([])
})

type Panel = Awaited<ReturnType<typeof openPanel>>

function drawn(panel: Panel): { root: Painted; count: number } {
  elements.made = 0
  const root = panel.paint()

  return { root, count: elements.made }
}

function stopDraw(panel: Panel, share: number, count: number): void {
  elements.made = 0
  elements.stopAt = Math.min(count - 1, Math.floor(count * share))
  expect(() => panel.paint()).toThrow('interrupted')
  elements.stopAt = Infinity
}

function nodeIn(root: Painted, is: (n: Painted) => boolean, what: string): Painted {
  const found = allOf(root).find(is)
  if (!found) throw new Error(`${what} is not drawn`)

  return found
}

const buttonIn = (root: Painted, rowId: string, label: string) =>
  nodeIn(
    nodeIn(root, n => n.id === `row ${rowId}`, rowId),
    n => n.label === label,
    `${label} on ${rowId}`,
  )

function sessionOf(panel: Panel): Session {
  const read = panel.panel.scopes.provider.entryOf(SESSION)?.held.read
  if (read?.is !== 'read') throw new Error('the panel read no session')

  return read.session
}

const withItem = (s: Session, id: string, change: (item: Item) => Item): Session => ({
  ...s,
  ledger: { ...s.ledger, items: s.ledger.items.map(i => (i.id === id ? change(i) : i)) },
})

const pressesSent = () =>
  writtenFiles.flatMap(f => {
    const read = pressFile(f.text)
    return read.ok && isPressFile(read.file)
      ? [
          {
            session: f.path.split('/').at(-2),
            press: read.file.press,
            version: read.file.when?.find(w => w.kind === 'row-version')?.version,
          },
        ]
      : []
  })

const agentAt = (address: string, labels: Record<string, string>) => ({
  address,
  labels,
  program: { name: 'Claude Code', shell: false },
  state: 'live',
  report: { app: 'claude-code' },
})

async function openOn(on: 'session' | 'all' | 'group'): Promise<Panel> {
  const panel = await openPanel()
  const child = { [SESSION_LABEL]: 's-child', 'fleet.parent': 't1', 'fleet.role': 'coordinator' }
  if (on !== 'session') setExtraTerminals([agentAt('t4', child)])
  panel.paint()
  await panel.settle()
  if (on === 'all') toAll(panel)
  if (on === 'group') panel.click(nodeIn(panel.paint(), n => n.id === 'tab group', 'the Group tab'))
  panel.paint()
  await panel.settle()

  return panel
}

for (const { name, on, idOf } of PAGES) {
  for (const by of ['click', 'key'] as const) {
    test(`a ${by} on an answer of ${name} sends the answer on screen when the draw of new ones was stopped`, async () => {
      for (const share of SHARES_PAINTED) {
        writtenFiles.length = 0
        const panel = await openOn(on)
        const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
        if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
        later(1_000)
        const onScreen = drawn(panel)
        const session = sessionOf(panel)
        await panel.publish(withItem(session, 'd11', i => ({ ...i, options: ['Delete them', ...i.options] })))
        stopDraw(panel, share, onScreen.count)
        if (by === 'click') panel.click(buttonIn(onScreen.root, idOf('d11'), 'Flick'))
        else panel.press('b', onScreen.root)
        await panel.settle()

        expect(pressesSent()).toMatchObject([
          {
            session: 's1',
            press: { action: 'answer', id: 'd11', option: 'Flick' },
            version: rowVersion(session, 'd11'),
          },
        ])
      }
    })
  }

  test(`a reply sent from the field on ${name} names the question on screen when the draw of a new one was stopped`, async () => {
    for (const share of SHARES_PAINTED) {
      writtenFiles.length = 0
      const panel = await openOn(on)
      const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
      if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
      later(1_000)
      panel.click(buttonIn(panel.paint(), idOf('d11'), 'Reply'))
      const onScreen = drawn(panel)
      const session = sessionOf(panel)
      await panel.publish(withItem(session, 'd11', i => ({ ...i, ask: 'Delete the old gestures?' })))
      stopDraw(panel, share, onScreen.count)
      const field = panel.panel.input?.state
      if (!field) throw new Error('the reply field is not open')
      typeIn(field, 'Yes')
      ;(field as unknown as { submit(): void }).submit()
      await panel.settle()

      expect(pressesSent()).toMatchObject([{ press: { id: 'd11' }, version: rowVersion(session, 'd11') }])
    }
  })

  test(`the titles of ${name} stay in sight after a draw of it was stopped`, async () => {
    const hiddenTexts = (root: Painted): string[] => {
      const isHidden = (n: Painted | null): boolean => n !== null && (n.style.opacity === 0 || isHidden(n.parent))
      return allOf(root).flatMap(n => (n.text !== null && n.text !== '' && isHidden(n) ? [n.text] : []))
    }
    for (const share of SHARES_PAINTED) {
      const panel = await openOn(on)
      const sizeOf = () => ({ width: 300, height: 20 })
      const settled = () => {
        for (let i = 0; i < 4; i += 1) {
          later(SETTLED_MS)
          panel.measure(sizeOf)
        }
        return drawn(panel)
      }
      const before = settled()
      stopDraw(panel, share, before.count)

      expect(hiddenTexts(settled().root)).toEqual(hiddenTexts(before.root))
    }
  })
}

test('an answer pressed while the draw of another session was stopped goes to the session on screen', async () => {
  for (const share of SHARES_PAINTED) {
    writtenFiles.length = 0
    const panel = await openPanel()
    panel.paint()
    later(1_000)
    const onScreen = drawn(panel)
    const session = sessionOf(panel)
    setExtraTerminals([agentAt('t5', { [SESSION_LABEL]: 's-other' })])
    focusTerminal('t5')
    stopDraw(panel, share, 10)
    panel.click(buttonIn(onScreen.root, 'd11', 'Flick'))
    await panel.settle()

    expect(pressesSent()).toMatchObject([
      { session: 's1', press: { action: 'answer', id: 'd11', option: 'Flick' }, version: rowVersion(session, 'd11') },
    ])
  }
})

test('w opens the sections on screen, and no other, when the draw of one more section was stopped', async () => {
  for (const share of SHARES_PAINTED) {
    const panel = await openOn('all')
    const session = sessionOf(panel)
    await panel.publish({ ...session, ledger: { ...session.ledger, findings: [] } })
    panel.paint()
    later(SETTLED_MS)
    panel.paint()
    later(SETTLED_MS)
    const onScreen = drawn(panel)
    expect(allOf(onScreen.root).some(n => n.id === 'button all-finds-toggle')).toBe(false)
    await panel.publish(session)
    stopDraw(panel, share, onScreen.count)
    panel.press('w', onScreen.root)

    expect([...panel.panel.scopes.all.expandedFolds]).toEqual(['all-prs'])
  }
})

test('Resume all resumes the sessions its count on screen covers when the draw of one more was stopped', async () => {
  const fileOf = (id: string, isStopped: boolean) => {
    const s = emptySession()
    const stop = { kind: 'api-error' as const, apiError: { cause: 'overloaded' as const, text: null } }
    const session = isStopped ? { ...s, stop: { ...stop, detail: 'overloaded_error', resets: null, at: NOW } } : s
    const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: id, terminal: `t-${id}` }
    return JSON.stringify(herdrEnvelope({ ...from, writtenAt: clock, remoteActions: [...REMOTE_ACTIONS] }, session))
  }
  const put = (id: string, isStopped: boolean) =>
    sessionFiles.set(`here /app/inbox/sessions/${id}.json`, fileOf(id, isStopped))
  for (const share of SHARES_PAINTED) {
    writtenFiles.length = 0
    const panel = await openPanel()
    setExtraTerminals(
      ['s-a', 's-b', 's-c'].map(id => agentAt(`t-${id}`, { [SESSION_LABEL]: id, [HOME_LABEL]: '/app' })),
    )
    for (const id of ['s-a', 's-b', 's-c']) put(id, id !== 's-c')
    panel.paint()
    await panel.settle()
    toAll(panel)
    panel.paint()
    await panel.settle()
    const onScreen = drawn(panel)
    put('s-c', true)
    later(5_000)
    await panel.panel.scopes.provider.refresh(panel.cx as never, false, clock)
    stopDraw(panel, share, onScreen.count)
    panel.click(nodeIn(onScreen.root, n => n.label === 'Resume 2', 'Resume 2'))
    await panel.settle()

    expect(pressesSent().map(p => p.session)).toEqual(['s-a', 's-b'])
  }
})

test('a session whose first draw was stopped as it came into view shows its inbox in the next draw', async () => {
  const panel = await openPanel()
  setExtraTerminals([agentAt('t5', { [SESSION_LABEL]: 's-other', [HOME_LABEL]: '/app' })])
  const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's-other', terminal: 't5', writtenAt: NOW }
  sessionFiles.set(
    'here /app/inbox/sessions/s-other.json',
    JSON.stringify(herdrEnvelope(from, demoSession(NOW, 'Claude'))),
  )
  panel.paint()
  await panel.settle()
  await panel.panel.scopes.provider.refresh(panel.cx as never, false, clock)
  const enter = spyOn(SessionPage.prototype, 'enter').mockImplementationOnce(() => {
    throw new Error('interrupted')
  })
  focusTerminal('t5')
  expect(() => panel.paint()).toThrow('interrupted')
  enter.mockRestore()
  panel.paint()
  await panel.settle()

  expect(allOf(panel.paint()).some(n => n.id === 'row d11')).toBe(true)
})

test('Help gives way to the terminal the person moved to when the draw that saw the move was stopped', async () => {
  const panel = await openPanel()
  setExtraTerminals([agentAt('t5', { [SESSION_LABEL]: 's-other', [HOME_LABEL]: '/app' })])
  panel.paint()
  await panel.settle()
  panel.press('?')
  const { scopes, pages } = panel.panel
  const sync = spyOn(scopes, 'syncTerminals').mockImplementationOnce(() => {
    throw new Error('interrupted')
  })
  focusTerminal('t5')
  expect(() => panel.paint()).toThrow('interrupted')
  sync.mockRestore()
  panel.paint()

  expect(pages.isHelpShown).toBe(false)
})

test('a Status counts as seen as the last finished draw showed it, not as a stopped draw had it', async () => {
  for (const share of SHARES_PAINTED.slice(1)) {
    writtenFiles.length = 0
    const panel = await openPanel()
    panel.panel.page.apply([{ type: 'show-tab', tab: 'overview' }], panel.cx as never)
    const onScreen = drawn(panel)
    const read = panel.panel.page.readSession
    if (read === null) throw new Error('the panel read no session')
    const { envelope, session } = read
    await panel.publish(session, { envelope: { ...envelope, writtenAt: envelope.writtenAt + 1_000 } })
    stopDraw(panel, share, onScreen.count)
    for (let lookedMs = 0; lookedMs <= LOOK_MIN_MS; lookedMs += 1_000) {
      await panel.panel.checkLook()
      later(1_000)
    }
    await panel.panel.checkLook(true)
    const looks = writtenFiles.flatMap(f => {
      const written = pressFile(f.text)
      return written.ok && 'look' in written.file ? [written.file.look.drawnWrittenAt] : []
    })

    expect(looks).toEqual([envelope.writtenAt])
  }
})
