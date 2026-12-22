import { expect, test } from 'bun:test'

import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { emptySession } from '../../core/view/session-files'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider, type HerdrTerminalRecord } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { initialPaneScope, isPinnedScope } from '../src/scope'
import { ScopeController } from '../src/scope-controller'
import { allOf, openPanel } from './gpui-stand-in'
import { NO_WAIT } from './host-tasks'

function questionSession(id: string, ask: string, now: number, rec = 'Yes') {
  const s = emptySession()
  return {
    ...s,
    ledger: {
      ...s.ledger,
      overview: {
        head: { title: `Work on ${id}`, description: 'Implementing scoped inbox' },
        subjects: [],
        children: [],
        askSubjects: {},
        nextId: 1,
        nextChildId: 1,
        goal: {
          text: `Ship ${id}`,
          setAt: now - 1000,
          metAt: null,
          was: null,
          isAwaitingMilestones: false,
          source: 'inferred' as const,
        },
        removedGoals: [],
        goalRemoved: null,
        milestones: [],
        nextMilestoneId: 1,
        serves: {},
        goalRefused: null,
        lastLookAt: null,
        missedInLastLook: {},
        look: null,
        lastCallReadAt: null,
        changedAt: now,
        quietCalls: 0,
      },
      items: [
        {
          id: 'i1',
          kind: 'question' as const,
          label: '1',
          ask,
          context: `Need confirmation for ${id}`,
          options: ['Yes', 'No'],
          rec,
          recReason: 'Unblocks pipeline',
          helps: [],
          turn: 1,
          at: now - 500,
          from: 'record' as const,
        },
      ],
    },
  }
}

test('initialPaneScope reads all and fleet pane props cleanly', () => {
  expect(initialPaneScope(undefined)).toEqual({ kind: 'follow' })
  expect(isPinnedScope(initialPaneScope({ scope: 'all' }))).toBe(true)
  expect(initialPaneScope({ scope: 'all' })).toEqual({ kind: 'all' })
  expect(initialPaneScope({ scope: 'fleet:herdr:local:coord' })).toEqual({
    kind: 'fleet',
    rootKey: 'herdr:local:coord',
  })
})

test('multi-session Status expands and answers inline asks, writes 2-min remote expiry, and skips child statusShown', async () => {
  const now = 1_700_000_000_000
  const writes: { path: string; text: string; machine: string | null }[] = []
  const woken: { terminal: string; pressId: string }[] = []
  const files = new Map<string, string>()

  const localEnv = JSON.stringify(
    herdrEnvelope(
      {
        host: 'claude-code',
        agent: 'Claude',
        sessionId: 's-coord',
        terminal: 't1',
        writtenAt: now,
        remoteActions: [...REMOTE_ACTIONS],
      },
      questionSession('coord', 'Approve coordinator rollout?', now),
    ),
  )
  const remoteEnv = JSON.stringify(
    herdrEnvelope(
      {
        host: 'claude-code',
        agent: 'Claude',
        sessionId: 's-child',
        terminal: 't2',
        writtenAt: now,
        remoteActions: [...REMOTE_ACTIONS],
      },
      questionSession('child', 'Rotate staging key?', now),
    ),
  )
  files.set('local:/app/inbox/sessions/s-coord.json', localEnv)
  files.set('host-b:/remote-app/inbox/sessions/s-child.json', remoteEnv)

  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string, opts?: { on?: string | null }) =>
      files.get(`${opts?.on ?? 'local'}:${path}`) ?? null,
    writeTextFile: async (path: string, text: string) => {
      writes.push({ path, text, machine: null })
      return null
    },
    exec: async (cmd: string, args: string[], opts: { on?: string | null }) => {
      if (cmd === 'cksum') return { code: 0, stdout: `123 500 ${args[0] ?? ''}`, stderr: '' }
      if (cmd === 'sh' && opts.on) {
        const path = args[args.length - 2] ?? ''
        const text = args[args.length - 1] ?? ''
        writes.push({ path, text, machine: opts.on })
        return { code: 0, stdout: '', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    },
    hc: async (args: string[]) => {
      const [sub, terminal, kv] = args
      if (sub === 'label' && terminal && kv) {
        woken.push({ terminal, pressId: kv.split('=')[1] ?? '' })
      }
      return { code: 0, stdout: '', stderr: '' }
    },
  }

  const ioFor = (machine: string | null) => ({
    now: () => now,
    random: () => 0.123456,
    write: async (path: string, text: string) => {
      writes.push({ path, text, machine })
      return null
    },
    isGone: async () => false,
    claim: async () => true,
    wake: async (terminal: string, pressId: string) => {
      woken.push({ terminal, pressId })
    },
  })

  const placeOn = placesOn(calls, ioFor(null), m => ioFor(m))
  const controller = new ScopeController(placeOn)
  type TestCx = {
    notifies: number
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: () => { cancel(): void }; after: () => { cancel(): void } }
  }
  const cx: TestCx = {
    notifies: 0,
    notify() {
      cx.notifies++
    },
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  }

  const terminals: HerdrTerminalRecord[] = [
    {
      address: 't1',
      title: 'Coordinator',
      labels: { [SESSION_LABEL]: 's-coord', [HOME_LABEL]: '/app', 'inbox.role': 'coordinator' },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
    {
      address: 'host-b/t2',
      title: 'Remote worker',
      parent: 't1',
      labels: { [SESSION_LABEL]: 's-child', [HOME_LABEL]: '/remote-app', 'inbox.parent': 's-coord' },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    },
  ]

  controller.init({ scope: 'all' }, false, () => true, cx)
  controller.syncTerminals(terminals, false, cx, now)
  await controller.provider.refresh(NO_WAIT, false, now)

  // Switch to Status tab and verify both sessions share i1 without block-id collision.
  controller.pickTab('overview', cx)
  const initialDraw = controller.draw(null, now)
  expect(initialDraw.footer.showAllTab).toBe(true)
  expect(initialDraw.footer.isAllActive).toBe(true)
  expect(initialDraw.footer.allAsks).toBe(2)
  const askLines = initialDraw.blocks.filter(b => b.kind === 'row')
  expect(askLines.map(b => b.id)).toEqual(['scoped:herdr:local:s-coord/i1', 'scoped:herdr:host-b:s-child/i1'])

  controller.selectRow('scoped:herdr:host-b:s-child/i1', cx)

  const expandedDraw = controller.draw(null, now)
  const expandedLine = expandedDraw.blocks.find(b => b.id === 'scoped:herdr:host-b:s-child/i1')
  if (expandedLine?.kind !== 'row') throw new Error('expected expanded ask row')
  const yesButton = expandedLine.buttons.find(b => b.label.startsWith('Yes'))
  expect(yesButton).toBeDefined()

  const outcome = await controller.provider.apply(
    'herdr:host-b:s-child',
    yesButton!.does.is === 'press' ? yesButton!.does.press : { action: 'done', id: 'i1' },
    { preconditions: [], label: 'Yes', uiPressId: 1, now },
  )
  // Expect local press file written onto host-b with remote 2-minute expiry and zero statusShown writes.
  expect(outcome.is).toBe('taken')
  expect(writes.some(w => w.machine === 'host-b' && w.path.startsWith('/remote-app/inbox/presses/s-child/'))).toBe(true)
  const pressWrite = writes.find(w => w.machine === 'host-b')!
  const parsed = pressFile(pressWrite.text)
  expect(parsed.ok).toBe(true)
  if (parsed.ok && 'when' in parsed.file) {
    expect(parsed.file.when).toEqual([{ kind: 'expires-at', at: now + REMOTE_PRESS_EXPIRY_MS }])
  }
  expect(writes.some(w => w.text.includes('statusShown'))).toBe(false)

  // Ending a previously-read session keeps state: 'ended' on subsequent list(now) calls.
  controller.syncTerminals(
    terminals.map(t => (t.address === 'host-b/t2' ? { ...t, program: { name: 'zsh', shell: true }, report: null } : t)),
    false,
    cx,
    now + 1000,
  )
  const endedChild = controller.provider.list(now + 1000).summaries.find(s => s.sessionKey === 'herdr:host-b:s-child')
  expect(endedChild?.state).toBe('ended')
})

test('unreachable remote host consolidates degraded banner and suppresses Nothing needs you', async () => {
  const now = 1_700_000_000_000
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async () => null,
    writeTextFile: async () => null,
    exec: async () => {
      throw new Error('ssh timed out')
    },
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  provider.syncTerminals(
    [
      {
        address: 'box-2/t1',
        labels: { [SESSION_LABEL]: 's1' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t2',
        labels: { [SESSION_LABEL]: 's2' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    now,
  )
  expect(provider.list(now).unread.sort()).toEqual(['herdr:box-2:s1', 'herdr:box-2:s2'])
  await provider.refresh(NO_WAIT, false, now)

  const controller = new ScopeController(placesOn(calls, io, () => io))
  const list = provider.list(now)
  expect(list.unread).toEqual([])
  expect(list.degraded).toHaveLength(1)
  expect(list.degraded[0]?.affectedSessionKeys.sort()).toEqual(['herdr:box-2:s1', 'herdr:box-2:s2'])

  const draw = drawScopedScreen({
    view: {
      scope: { kind: 'all' },
      isMultiSession: true,
      marksChildStatusSeen: false,
      canSayNothingNeeded: false,
      degradedSources: list.degraded.map(d => ({ ...d, sessions: [] })),
      unreadSessions: 0,
      counts: { asks: 0, findings: 0, prs: 0, sessions: 2, running: 0, waiting: 0 },
      elsewhereAsks: 0,
      status: { nodes: [] },
      asks: [],
      findings: [],
      prs: [],
      chips: [],
    },
    tab: 'needsYou',
    selectedKey: null,
    now,
    lookup: () => undefined,
  })

  expect(draw.banners).toHaveLength(1)
  expect(draw.banners[0]?.lead).toContain('box-2')
  const empty = draw.blocks[0]
  expect(empty?.kind === 'empty' && !empty.empty.title.toLowerCase().includes('nothing')).toBe(true)
  void controller
})

test('empty Status tab does not crash, Place caches sums per session, unsure SSH write returns unknown, and a remote terminal’s parent resolves as this core names it', async () => {
  const now = 1_700_000_000_000
  const emptyStatusDraw = drawScopedScreen({
    view: {
      scope: { kind: 'all' },
      isMultiSession: true,
      marksChildStatusSeen: false,
      canSayNothingNeeded: true,
      degradedSources: [],
      unreadSessions: 0,
      counts: { asks: 0, findings: 0, prs: 0, sessions: 0, running: 0, waiting: 0 },
      elsewhereAsks: 0,
      status: { nodes: [] },
      asks: [],
      findings: [],
      prs: [],
      chips: [],
    },
    tab: 'overview',
    selectedKey: null,
    now,
    lookup: () => undefined,
  })
  expect(emptyStatusDraw.blocks).toHaveLength(1)
  expect(emptyStatusDraw.blocks[0]?.kind).toBe('empty')

  // Per-session lastSum caching on shared remote Place + unsure write outcome + remote parent priority.
  const files = new Map<string, string>()
  const makeRemoteEnv = (sid: string) =>
    JSON.stringify(
      herdrEnvelope(
        {
          host: 'claude-code',
          agent: 'Claude',
          sessionId: sid,
          terminal: 't1',
          writtenAt: now,
          remoteActions: [...REMOTE_ACTIONS],
        },
        questionSession(sid, `Approve ${sid}?`, now),
      ),
    )
  files.set('box-2:/remote/inbox/sessions/r1.json', makeRemoteEnv('r1'))
  files.set('box-2:/remote/inbox/sessions/r2.json', makeRemoteEnv('r2'))
  let remoteReads = 0
  const placeOn = placesOn(
    {
      appHome: () => '/app',
      home: () => '/home',
      readTextFile: async (path: string, opts?: { on?: string | null }) => {
        if (opts?.on === 'box-2') remoteReads++
        return files.get(`${opts?.on ?? 'local'}:${path}`) ?? null
      },
      writeTextFile: async () => null,
      exec: async (cmd: string, args: string[]) => {
        if (cmd === 'cksum') {
          const file = args[0] ?? ''
          return { code: 0, stdout: file.endsWith('r1.json') ? `111 100 ${file}` : `222 100 ${file}`, stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      },
      hc: async () => ({ code: 0, stdout: '', stderr: '' }),
    },
    {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    () => ({
      now: () => now,
      random: () => 0.5,
      write: async () => ({ unsure: 'ssh timed out' }),
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    }),
  )
  const provider = new HerdrProvider(placeOn)
  provider.syncTerminals(
    [
      {
        address: 't1',
        labels: { [SESSION_LABEL]: 'local-main', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t1',
        labels: { [SESSION_LABEL]: 'r1', [HOME_LABEL]: '/remote', 'inbox.role': 'coordinator' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t2',
        parent: 'box-2/t1',
        labels: { [SESSION_LABEL]: 'r2', [HOME_LABEL]: '/remote' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    now,
  )
  expect(provider.entryOf('herdr:local:local-main')?.role).toBe('coordinator')
  expect(provider.entryOf('herdr:box-2:r2')?.nativeParentKey).toBe('herdr:box-2:r1')

  let redraws = 0
  expect(await provider.refresh(NO_WAIT, true, now, { changed: () => redraws++ })).toBe(true)
  expect(redraws).toBe(3)
  const afterFirst = remoteReads
  expect(await provider.refresh(NO_WAIT, true, now + 1000, { changed: () => redraws++ })).toBe(false)
  expect(redraws).toBe(3)
  // Both remote sessions hit unchanged in Place.lastSum without re-reading JSON files.
  expect(remoteReads).toBe(afterFirst)

  const unsureOutcome = await provider.apply(
    'herdr:box-2:r1',
    { action: 'done', id: 'i1' },
    { preconditions: [], label: 'Done', uiPressId: 1, now },
  )
  expect(unsureOutcome.is).toBe('unknown')

  // Nested Status draw includes ancestor 'past' strokes, 'mid'/'last' branches, and 'down' trunks.
  files.set('box-2:/remote/inbox/sessions/r3.json', makeRemoteEnv('r3'))
  files.set('box-2:/remote/inbox/sessions/r4.json', makeRemoteEnv('r4'))
  const controller = new ScopeController(placeOn)
  controller.syncTerminals(
    [
      {
        address: 'box-2/t1',
        labels: { [SESSION_LABEL]: 'r1', [HOME_LABEL]: '/remote', 'inbox.role': 'coordinator' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t2',
        parent: 'box-2/t1',
        labels: { [SESSION_LABEL]: 'r2', [HOME_LABEL]: '/remote' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t3',
        parent: 'box-2/t2',
        labels: { [SESSION_LABEL]: 'r3', [HOME_LABEL]: '/remote' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 'box-2/t4',
        parent: 'box-2/t1',
        labels: { [SESSION_LABEL]: 'r4', [HOME_LABEL]: '/remote' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    {
      notify() {},
      sleep: async () => undefined,
      spawn() {},
      timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
    },
    now,
  )
  await controller.provider.refresh(NO_WAIT, true, now)
  controller.setScope(
    { kind: 'all' },
    {
      notify() {},
      sleep: async () => undefined,
      spawn() {},
      timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
    },
  )
  controller.pickTab('overview', {
    notify() {},
    sleep: async () => undefined,
    spawn() {},
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  })
  const treeDraw = controller.draw(null, now)
  const rootNode = treeDraw.blocks.find(b => b.id === 'scoped-node herdr:box-2:r1')
  const midChildNode = treeDraw.blocks.find(b => b.id === 'scoped-node herdr:box-2:r2')
  const grandChildNode = treeDraw.blocks.find(b => b.id === 'scoped-node herdr:box-2:r3')
  const grandChildAsk = treeDraw.blocks.find(b => b.kind === 'row' && b.id.includes('r3'))
  expect(rootNode?.kind === 'status' ? rootNode.tree : []).toEqual([{ depth: 0, is: 'down' }])
  expect(midChildNode?.kind === 'status' ? midChildNode.tree : []).toEqual([
    { depth: 0, is: 'mid' },
    { depth: 1, is: 'down' },
  ])
  // Under midChildNode (depth 1, has sibling r4), grandChildNode carries 'past' at depth 0, 'last' at depth 1, and 'down' at depth 2.
  expect(grandChildNode?.kind === 'status' ? grandChildNode.tree : []).toEqual([
    { depth: 0, is: 'past' },
    { depth: 1, is: 'last' },
    { depth: 2, is: 'down' },
  ])
  // Grandchild's ask sits under a 'last' child (r3), so depth 1 is omitted while depth 0 remains 'past'.
  expect(grandChildAsk?.kind === 'row' ? grandChildAsk.tree : []).toEqual([
    { depth: 0, is: 'past' },
    { depth: 2, is: 'last' },
  ])

  const panel = await openPanel()
  panel.panel.scopes.syncTerminals(
    [
      {
        address: 't1',
        labels: { [SESSION_LABEL]: 's1' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    panel.cx as never,
    now,
  )
  await panel.panel.scopes.provider.refresh(NO_WAIT, false, now)
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  const press = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
  press?.({ keystroke: 'right' }, panel.cx)
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })
  expect(panel.panel.page.ui.tab).toBe('overview')

  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.panel.scopes.openField('scoped:herdr:local:s1/i1', 'Reply to Worker…', panel.cx as never)
  expect(panel.panel.input?.rowId).toBe('scoped:herdr:local:s1/i1')
  const paintedWithField = panel.paint()
  expect(paintedWithField).toBeDefined()
})
