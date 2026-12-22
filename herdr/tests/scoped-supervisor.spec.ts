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
import { footerSummaryOf } from '../src/scope'
import { ScopeController } from '../src/scope-controller'
import { finishedDraw } from './finished-draw'
import { allOf, copyPlace, focusTerminal, openPanel, setExtraTerminals } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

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

test('A fleet.parent label alone puts a coordinator in the default Group, typing hold, auto-unpin, root subtitle/banners, jump scroll, and option hotkeys', async () => {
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
  const cx = { ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } }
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

  const draw1 = finishedDraw(controller, 't-meta', now)
  expect(draw1.header?.title).toBe('Meta')
  expect(draw1.header?.subtitle).toBe('Ship supervisor cockpit cleanly')
  expect(draw1.header?.canEscapeToSession).toBe(true)
  expect(draw1.footer.isDefaultGroup).toBe(true)
  expect(draw1.footer.showSessionTab).toBe(false)
  expect(draw1.banners.some(b => b.kind === 'hooks-trust')).toBe(true)
  expect(draw1.banners.some(b => b.kind === 'update-failed')).toBe(true)

  const qRow = draw1.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === 'scoped:herdr:local:s-dom/q1')
  if (!qRow) throw new Error('Missing qRow')
  expect(qRow.buttons.slice(0, 6).map(b => b.hotkey)).toEqual(['a', 'b', 'c', 'f', 'g', 'h'])

  controller.openField(qRow.id, 'Reply…', cx)
  controller.editDraft(qRow.id, 'Hold this draft')
  controller.syncTerminals(terms.slice(0, 1), false, cx, now + 10)
  expect(controller.isShowingZoomed('t-meta', now + 10)).toBe(true)
  finishedDraw(controller, 't-meta', now + 10)
  expect(controller.typing).toBeNull()
  expect(controller.drafts.get(qRow.id)).toBe('Hold this draft')
  expect(controller.isShowingZoomed('t-meta', now + 10)).toBe(false)

  controller.syncTerminals(terms, false, cx, now + 20)
  controller.setScope({ kind: 'fleet', rootKey: 'herdr:local:s-meta' }, cx)
  expect(controller.scope).toEqual({ kind: 'fleet', rootKey: 'herdr:local:s-meta' })
  controller.syncTerminals(terms.slice(0, 1), false, cx, now + 30)
  expect(controller.settleScope('t-meta', now + 30).isZoomed).toBe(false)
  expect(controller.scope).toEqual({ kind: 'follow' })
})

test('Isolated footer (+N elsewhere, All exit), plain-shell ? help toggle, jump scroll index, and scoped Explain', async () => {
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
  const sOther = {
    ...sMeta,
    sessionKey: 'herdr:local:s-other',
    sessionId: 's-other',
    name: 'Other',
    role: 'standalone' as const,
    asks: [question],
  }

  const isolatedNoAsks = footerSummaryOf([sOther, { ...sMeta, asks: [] }], null, { kind: 'follow' }, sOther.sessionKey)
  expect(isolatedNoAsks.elsewhereAsks).toBe(0)
  expect(isolatedNoAsks.showAllTab).toBe(false)

  const isolatedWithAsks = footerSummaryOf(
    [sOther, { ...sDom, explicitParentKey: null }],
    null,
    { kind: 'follow' },
    sOther.sessionKey,
  )
  expect(isolatedWithAsks.elsewhereAsks).toBe(2)
  expect(isolatedWithAsks.showSessionTab).toBe(false)

  const exitAll = footerSummaryOf([sOther, sDom], null, { kind: 'all' }, sOther.sessionKey)
  expect(exitAll.exitAllLabel).toBe('← Other')
  expect(exitAll.showAllTab).toBe(false)
  expect(exitAll.groupRootKey).toBe(null)
  expect(exitAll.showSessionTab).toBe(false)

  const stopAsk = {
    ...question,
    id: 'session',
    kind: 'stop' as const,
    title: 'Stopped',
    actions: ['Resume'],
  }
  const stoppedDelegate = { ...sDom, role: 'delegate' as const, asks: [{ ...stopAsk, stopKind: 'api-error' as const }] }
  const coordinator = footerSummaryOf([sMeta, stoppedDelegate], null, { kind: 'follow' }, sMeta.sessionKey)
  expect(coordinator.isDefaultGroup).toBe(false)
  expect(coordinator.elsewhereAsks).toBe(1)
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
      now,
      lookup: () => undefined,
    }).blocks,
    ...drawScopedScreen({
      view: scoped,
      tab: 'findings',
      selectedKey: `scoped:${sDom.sessionKey}/f1`,
      now,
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
    now,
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
    now,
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
  expect(panel.panel.page.ui.isHelpShown).toBe(true)
  expect(allOf(helpPainted).some(n => n.id === 'inbox-footer')).toBe(true)
  panel.press('escape')
  expect(panel.panel.page.ui.isHelpShown).toBe(false)

  focusTerminal('t1')
  setExtraTerminals([
    {
      address: 't-child',
      parent: 't1',
      labels: { [SESSION_LABEL]: 's-child', 'fleet.role': 'coordinator' },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
  ])
  const activeJump = panel.panel.scopes.drawZoomed('t1', Date.now())
  const targetIdx = activeJump.blocks.findIndex(b => b.id === 'all-active')
  expect(targetIdx).toBeGreaterThanOrEqual(0)
  panel.panel.scopes.jumpTo(
    { id: 'jump-active', label: 'Active', count: 1, targetBlockId: 'all-active', foldId: 'all-finds' },
    panel.cx as never,
  )
  expect(panel.panel.scopes.expandedFolds.has('all-finds')).toBe(true)
  await Bun.sleep(2)
  const listOf = () => {
    const list = allOf(panel.paint()).find(n => n.id === 'inbox-list')
    if (!list) throw new Error('Missing list')
    return list
  }
  const hasFindsUnderActive = (list: ReturnType<typeof listOf>) => {
    const texts = allOf(list.kids[targetIdx + 1] ?? list).map(n => n.text ?? '')
    return texts.some(t => t.startsWith('Active')) && texts.some(t => t.startsWith('Finds'))
  }
  const laidOut = listOf()
  expect(laidOut.scroll?.scrolledTo.at(-1)).not.toBe(targetIdx + 1)
  expect(hasFindsUnderActive(laidOut)).toBe(true)
  const scrolled = listOf()
  expect(scrolled.scroll?.scrolledTo.at(-1)).toBe(targetIdx + 1)
  expect(hasFindsUnderActive(scrolled)).toBe(true)
  expect(listOf().kids.length).toBeGreaterThan(targetIdx + 2)
  setExtraTerminals([])
})

test('Following a standalone terminal out of a Group lets go of the Group Reply field and keeps its draft', async () => {
  const now = 1_700_000_000_000
  const base = emptySession()
  const question = {
    ...{ id: 'q1', kind: 'question' as const, label: '1', ask: 'Ship it?', context: null, options: ['Yes', 'No'] },
    ...{ rec: 'Yes', helps: [], turn: 1, at: now - 100, from: 'record' as const },
  }
  const fileOf = (sessionId: string, terminal: string, items: (typeof question)[]) =>
    JSON.stringify(
      herdrEnvelope(
        { host: 'claude-code', agent: 'Claude', sessionId, terminal, writtenAt: now, remoteActions: REMOTE_ACTIONS },
        { ...base, ledger: { ...base.ledger, items } } as never,
      ),
    )
  const files = new Map([
    ['/app/inbox/sessions/s-meta.json', fileOf('s-meta', 't-meta', [])],
    ['/app/inbox/sessions/s-dom.json', fileOf('s-dom', 't-dom', [question])],
  ])
  const controller = makeController(files, now)
  const cx = { ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } }
  const agent = (address: string, labels: Record<string, string>) => ({
    address,
    labels: { [HOME_LABEL]: '/app', ...labels },
    program: { name: 'Claude Code', shell: false },
    state: 'live',
    report: { app: 'claude-code' },
  })
  controller.syncTerminals(
    [
      agent('t-meta', { [SESSION_LABEL]: 's-meta', 'inbox.role': 'meta-coordinator' }),
      agent('t-dom', { [SESSION_LABEL]: 's-dom', 'fleet.parent': 't-meta', 'fleet.role': 'coordinator' }),
      agent('t-solo', { [SESSION_LABEL]: 's-solo' }),
    ],
    false,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const rowId = 'scoped:herdr:local:s-dom/q1'
  expect(finishedDraw(controller, 't-meta', now).blocks.some(b => b.id === rowId)).toBe(true)
  controller.openField(rowId, 'Reply…', cx)
  controller.editDraft(rowId, 'Hold this draft')

  expect(controller.viewFor('t-solo', now).isZoomed).toBe(false)
  expect(controller.typing).toBe(rowId)
  expect(controller.settleScope('t-solo', now).isZoomed).toBe(false)
  controller.drew(null)
  expect(controller.typing).toBeNull()
  expect(controller.drafts.get(rowId)).toBe('Hold this draft')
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
