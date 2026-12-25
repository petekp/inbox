import { NO_WAIT } from './host-tasks'
import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { sessionSummaryOf } from '../../core/remote/summary'
import { buildScopedView } from '../../core/view/scoped-view'
import { sessionView } from '../../core/view/session-view'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import type { RowBlock } from '../src/blocks'
import { drawScopedScreen } from '../src/draw-scoped'
import { placesOn } from '../src/place'
import { RowClock } from '../src/row-clock'
import { ScopeController } from '../src/scope-controller'
import { allOf, copyPlace, focusTerminal, openPanel, setExtraTerminals } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { groupScope, listOn } from './list-on'
import { ownContext } from './own-context'

function makeController(files: Map<string, string>, now: number) {
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async (path: string, text: string) => {
      files.set(path, text)
      return null
    },
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.5,
    write: async (path: string, text: string) => {
      files.set(path, text)
      return null
    },
    isGone: async (path: string) => !files.has(path),
    claim: async () => true,
    wake: async () => undefined,
  }
  return new ScopeController(placesOn(calls, io, () => io))
}

test('A fleet.parent label alone puts a coordinator in the default Group, typing hold, root goal/banners, and option hotkeys', async () => {
  const now = 1_700_000_000_000
  const base = emptySession()
  const metaSession = {
    ...base,
    overviewFailure: { at: now - 10, cause: 'no-answer' as const, answer: null },
    ledger: {
      ...base.ledger,
      overview: {
        goal: { text: 'Ship supervisor cockpit cleanly', setAt: now - 500, metAt: null, was: null },
        head: { title: 'Meta head', description: null },
        subjects: [],
        lastItems: [],
      },
      findings: [
        { id: 'f1', kind: 'issue' as const, title: 'Jump target issue', detail: null, path: null, at: now - 100 },
      ],
      prs: [
        {
          ref: 'org/repo#99',
          number: 99,
          title: 'Open fleet PR',
          status: 'Ready',
          tone: 'notice' as const,
          actions: [],
          updatedAt: now - 50,
          isBranchOwner: true,
        },
      ],
    },
  }
  const files = new Map<string, string>([
    [
      '/app/inbox/sessions/s-meta.json',
      JSON.stringify(
        herdrEnvelope(
          {
            host: 'codex',
            agent: 'Codex',
            sessionId: 's-meta',
            terminal: 't-meta',
            writtenAt: now,
            hooksTrust: 'untrusted',
            remoteActions: REMOTE_ACTIONS,
          },
          metaSession as never,
        ),
      ),
    ],
    [
      '/app/inbox/sessions/s-dom.json',
      JSON.stringify(
        herdrEnvelope(
          {
            host: 'claude-code',
            agent: 'Claude',
            sessionId: 's-dom',
            terminal: 't-dom',
            writtenAt: now,
            remoteActions: REMOTE_ACTIONS,
          },
          {
            ...base,
            ledger: {
              ...base.ledger,
              items: [
                {
                  id: 'q1',
                  kind: 'question',
                  label: '1',
                  ask: 'Pick one of five options?',
                  context: null,
                  options: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
                  rec: 'One',
                  helps: [],
                  turn: 1,
                  at: now - 200,
                  from: 'record',
                },
              ],
            },
          } as never,
        ),
      ),
    ],
  ])

  const controller = makeController(files, now)
  const cx = ownContext({ ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } })
  const terms = [
    {
      address: 't-meta',
      labels: {
        [SESSION_LABEL]: 's-meta',
        [HOME_LABEL]: '/app',
        'inbox.role': 'meta-coordinator',
        'inbox.title': 'Meta',
      },
      program: { name: 'Codex', shell: false },
      state: 'live',
      report: { app: 'codex' },
    },
    {
      address: 't-dom',
      labels: {
        'fleet.parent': 't-meta',
        [SESSION_LABEL]: 's-dom',
        [HOME_LABEL]: '/app',
        'fleet.role': 'coordinator',
        'inbox.title': 'Dom',
      },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
  ]
  controller.syncTerminals(terms, false, cx, now)
  await controller.provider.refresh(NO_WAIT, false, now)

  const { list, draw } = listOn(controller, groupScope('herdr:local:s-meta'))
  const draw1 = draw(now)
  expect(draw1.blocks.find(b => b.id === 'group-goal')).toMatchObject({ text: 'Ship supervisor cockpit cleanly' })
  expect(draw1.banners.some(b => b.kind === 'hooks-trust')).toBe(true)
  expect(draw1.banners.some(b => b.kind === 'update-failed')).toBe(true)

  const qRow = draw1.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === 'scoped:herdr:local:s-dom/q1')
  if (!qRow) throw new Error('Missing qRow')
  expect(qRow.buttons.slice(0, 6).map(b => b.hotkey)).toEqual(['a', 'b', 'c', 'f', 'g', 'h'])

  list.openField(qRow.id, 'Reply…', cx)
  list.editDraft(qRow.id, 'Hold this draft')
  controller.syncTerminals(terms.slice(0, 1), false, cx, now + 10)
  draw(now + 10)
  expect(list.typing).toBeNull()
  expect(list.drafts.get(qRow.id)).toBe('Hold this draft')
})

test('Scoped Explain reads as out, and ? opens Help from a plain shell', async () => {
  const now = 1_700_000_000_000
  const base = emptySession()
  const askSession = {
    ...base,
    ledger: {
      ...base.ledger,
      items: [
        {
          id: 'i1',
          kind: 'question' as const,
          label: '1',
          ask: 'Use single footer elsewhere pill?',
          context: null,
          options: ['Yes', 'No'],
          rec: 'Yes',
          helps: [],
          turn: 1,
          at: now - 100,
          from: 'record' as const,
        },
        {
          id: 'i2',
          kind: 'task' as const,
          label: '2',
          ask: 'Check migration script',
          context: null,
          options: [],
          rec: null,
          helps: [],
          turn: 1,
          at: now - 90,
          from: 'record' as const,
        },
      ],
      findings: [
        {
          id: 'f1',
          kind: 'issue' as const,
          title: 'Stale error line in status',
          detail: null,
          path: null,
          at: now - 80,
        },
      ],
    },
    lastActions: {
      i1: { action: 'explain', text: 'Explain', kind: 'talk' as const, at: now - 20, turnsStarted: 0 },
    },
  }
  const explainedView = sessionView(askSession as never, now, 60_000, NO_HOLDS, {})
  const sMeta = sessionSummaryOf({
    sessionKey: 'herdr:local:s-meta',
    sessionId: 's-meta',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Meta',
    project: '/app',
    agent: 'Claude',
    role: 'coordinator',
    writtenAt: now,
    session: base,
    view: sessionView(base, now, 60_000, NO_HOLDS, {}),
    remoteActions: REMOTE_ACTIONS,
  })
  const sDom = sessionSummaryOf({
    sessionKey: 'herdr:local:s-dom',
    sessionId: 's-dom',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Dom',
    project: '/app',
    agent: 'Claude',
    role: 'coordinator',
    explicitParentKey: 'herdr:local:s-meta',
    writtenAt: now,
    session: askSession as never,
    view: explainedView,
    remoteActions: REMOTE_ACTIONS,
  })
  const question = sDom.asks[0]
  if (!question) throw new Error('Missing first question')
  const stopAsk = {
    ...question,
    id: 'session',
    kind: 'stop' as const,
    title: 'Stopped',
    actions: ['Resume'],
  }
  const dialogAsk = { ...question, id: 'dialog:1', kind: 'dialog' as const }
  const permAsk = { ...question, id: 'dialog:permission:1', kind: 'permission' as const }
  const scoped = buildScopedView({
    summaries: [
      sMeta,
      {
        ...sDom,
        asks: [question, stopAsk, dialogAsk, permAsk],
      },
    ],
    scope: { kind: 'fleet', rootKey: sMeta.sessionKey },
  })
  const blocks = [
    ...drawScopedScreen({
      view: scoped,
      tab: 'needsYou',
      selectedKey: `scoped:${sDom.sessionKey}/i1`,
      clock: new RowClock(now),
      lookup: () => undefined,
    }).blocks,
    ...drawScopedScreen({
      view: scoped,
      tab: 'findings',
      selectedKey: `scoped:${sDom.sessionKey}/f1`,
      clock: new RowClock(now),
      lookup: () => undefined,
    }).blocks,
  ]
  const qRow = blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === `scoped:${sDom.sessionKey}/i1`)
  if (!qRow) throw new Error('Missing qRow')
  expect(qRow.buttons.map(b => b.label)).toEqual(['Yes (recommended)', 'No', 'Reply', 'Explain', 'Dismiss'])
  expect(qRow.buttons.map(b => b.unmarkedLabel)).toEqual(['Yes', undefined, undefined, undefined, undefined])
  const explainBtn = qRow.buttons.find(b => b.hotkey === 'e')
  if (!explainBtn) throw new Error('Missing explainBtn')
  expect(explainBtn.does).toMatchObject({ is: 'press', kind: 'talk', press: { action: 'explain', id: 'i1' } })
  expect(qRow.feedback).toMatchObject({ text: 'Explaining…', tone: 'muted' })

  const fRow = blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === `scoped:${sDom.sessionKey}/f1`)
  if (!fRow) throw new Error('Missing fRow')
  expect(fRow.buttons.map(b => b.label)).toEqual(['Fix', 'Reply', 'Explain', 'Dismiss'])
  expect(fRow.buttons.find(b => b.hotkey === 'e')?.does).toMatchObject({ is: 'press', kind: 'talk' })

  const stopDraw = drawScopedScreen({
    view: scoped,
    tab: 'needsYou',
    selectedKey: `scoped:${sDom.sessionKey}/session`,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  expect(
    stopDraw.blocks
      .find((b): b is RowBlock => b.kind === 'row' && b.id === `scoped:${sDom.sessionKey}/session`)
      ?.buttons.some(b => b.hotkey === 'e'),
  ).toBe(false)
  const dlgDraw = drawScopedScreen({
    view: scoped,
    tab: 'needsYou',
    selectedKey: `scoped:${sDom.sessionKey}/dialog:1`,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  expect(
    dlgDraw.blocks
      .find((b): b is RowBlock => b.kind === 'row' && b.id === `scoped:${sDom.sessionKey}/dialog:1`)
      ?.buttons.some(b => b.hotkey === 'e'),
  ).toBe(false)
  expect([...stopDraw.replyTargets.keys()]).toEqual([`scoped:${sDom.sessionKey}/i1`])
  expect([...dlgDraw.replyTargets.keys()]).toEqual([`scoped:${sDom.sessionKey}/i1`])

  const panel = await openPanel()
  focusTerminal('t2')
  panel.paint()
  panel.press('?')
  const helpPainted = panel.paint()
  expect(panel.panel.pages.isHelpShown).toBe(true)
  expect(allOf(helpPainted).some(n => n.id === 'page-bar')).toBe(true)
  panel.press('escape')
  panel.paint()
  expect(panel.panel.pages.isHelpShown).toBe(false)
  focusTerminal('t1')
})

test('Following a standalone terminal out of a Group lets go of the Group Reply field and keeps its draft', async () => {
  const panel = await openPanel()
  const child = {
    address: 't4',
    parent: 't1',
    labels: { [SESSION_LABEL]: 's-child', 'fleet.role': 'coordinator' },
    program: { name: 'Claude Code', shell: false },
    state: 'live',
    report: { app: 'claude-code' },
  }
  setExtraTerminals([child])
  panel.paint()
  await panel.settle()
  const groupTab = allOf(panel.paint()).find(n => n.id === 'tab group')
  if (groupTab === undefined) throw new Error('no Group tab')
  panel.click(groupTab)
  panel.paint()
  const { list } = panel.panel.pages
  if (list === null) throw new Error('the Group tab shows no list')
  const row = panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
  if (row === undefined) throw new Error('the Group drew no selected row')
  list.openField(row.id, 'Reply…', panel.cx as never)
  list.editDraft(row.id, 'Hold this draft')
  panel.paint()
  expect(panel.panel.input?.rowId).toBe(row.id)

  focusTerminal('t2')
  panel.paint()
  expect(list.typing).toBeNull()
  expect(panel.panel.input).toBeNull()
  expect(list.drafts.get(row.id)).toBe('Hold this draft')
  focusTerminal('t1')
  setExtraTerminals([])
})

const isUnseen = (node: Painted): boolean => {
  for (let at: Painted | null = node; at; at = at.parent) if (at.style.opacity === 0) return true
  return false
}

test("A supervisor's default Group keeps its Help words seen through its terminal's session change, with no new measure", async () => {
  copyPlace.agentSession = 's-before'
  const panel = await openPanel()
  setExtraTerminals([
    {
      address: 't4',
      labels: { [SESSION_LABEL]: 's-child', 'fleet.parent': 't1', 'fleet.role': 'coordinator' },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
  ])
  panel.paint()
  panel.press('?')
  const sizeOf = (n: Painted) => ({ width: n.id?.startsWith('help word') ? 40 : 300, height: 20 })
  panel.measure(sizeOf)
  copyPlace.agentSession = 's-after'
  await panel.settle()
  const root = panel.paint()
  copyPlace.agentSession = 's1'
  setExtraTerminals([])

  const helpWords = allOf(root).find(n => n.text === 'Select the next or previous row')
  if (!helpWords) throw new Error('Help drew no line for j k')
  expect(isUnseen(helpWords)).toBe(false)
})

test("A terminal's session change forgets its old page's sizes once the new page has drawn", async () => {
  const panel = await openPanel()
  const sizeOf = () => ({ width: 300, height: 20 })
  panel.measure(sizeOf)
  const oldKeys = allOf(panel.paint()).flatMap(n =>
    n.id?.startsWith('title ') && panel.panel.drawn.heights.get(n.id) !== undefined ? [n.id] : [],
  )
  copyPlace.agentSession = 's-other'
  await panel.settle()
  panel.measure(sizeOf)
  panel.paint()
  const keptOldKeys = oldKeys.filter(k => panel.panel.drawn.heights.get(k) !== undefined)
  copyPlace.agentSession = 's1'

  expect(oldKeys.length).toBeGreaterThan(0)
  expect(keptOldKeys).toEqual([])
})
