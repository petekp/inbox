import { expect, test } from 'bun:test'

import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { GIVE_UP_MS } from '../src/out'
import { placesOn } from '../src/place'
import { ScopeController } from '../src/scope-controller'
import { NO_WAIT } from './host-tasks'
import { groupScope, listOn } from './list-on'

test('A coordinator’s page supports inline Reply on asks and findings with draft preservation and remote expiry', async () => {
  const now = 1_700_000_000_000
  const writes: { path: string; text: string }[] = []
  let writeResult: string | null | { unsure: string } = null

  const workerSession = emptySession()
  const workerData = {
    ...workerSession,
    ledger: {
      ...workerSession.ledger,
      items: [
        {
          id: 'q-open',
          kind: 'question' as const,
          label: '1',
          ask: 'How should we name the release?',
          context: 'Open-ended release naming check',
          options: [],
          rec: null,
          helps: [],
          turn: 1,
          at: now - 500,
          from: 'record' as const,
        },
      ],
      findings: [
        {
          id: 'f1',
          kind: 'issue' as const,
          title: 'Missing lineage on Findings',
          detail: 'Observed during tree audit.',
          path: null,
          at: now - 400,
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
            host: 'claude-code',
            agent: 'Claude',
            sessionId: 's-meta',
            terminal: 't-meta',
            writtenAt: now,
            remoteActions: [...REMOTE_ACTIONS],
          },
          emptySession(),
        ),
      ),
    ],
    [
      '/app/inbox/sessions/s-wrk.json',
      JSON.stringify(
        herdrEnvelope(
          {
            host: 'claude-code',
            agent: 'Claude',
            sessionId: 's-wrk',
            terminal: 't-wrk',
            writtenAt: now,
            remoteActions: [...REMOTE_ACTIONS],
          },
          workerData,
        ),
      ),
    ],
  ])

  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async (path: string, text: string) => {
      writes.push({ path, text })
      return null
    },
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.25,
    write: async (path: string, text: string) => {
      if (writeResult === null) writes.push({ path, text })
      return writeResult
    },
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }

  const fieldCalls: boolean[] = []
  type TestCx = {
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: () => { cancel(): void }; after: () => { cancel(): void } }
  }
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  }

  const controller = new ScopeController(
    placesOn(calls, io, () => io),
    {
      onField: isMove => fieldCalls.push(isMove),
    },
  )
  controller.init(false, () => true, cx)
  controller.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 't-wrk',
        labels: { [SESSION_LABEL]: 's-wrk', [HOME_LABEL]: '/app', 'fleet.parent': 't-meta', 'inbox.title': 'Worker' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)

  const { list, draw, pressKey } = listOn(controller, groupScope('herdr:local:s-meta'))
  const rowOf = (blocks: ReturnType<typeof draw>['blocks'], id: string) => {
    const row = blocks.find(b => b.id === id)
    if (row?.kind !== 'row') throw new Error(`no row ${id}`)
    return row
  }

  const blockId = 'scoped:herdr:local:s-wrk/q-open'
  list.selectRow(blockId, cx)
  const draw1 = draw(now)
  expect(pressKey('t', draw1.blocks, cx)).toBe(true)
  expect(list.typing).toBe(blockId)
  expect(fieldCalls).toEqual([true])

  // Empty draft offers Cancel + Send; typing switches Cancel -> Discard.
  const typingRowEmpty = rowOf(draw(now).blocks, blockId)
  expect(typingRowEmpty.buttons).toEqual([])
  expect(typingRowEmpty.field?.buttons.map(b => b.label)).toEqual(['Cancel', 'Send'])

  list.editDraft(blockId, 'Use v0.10.0 RC1', cx)
  const draw3 = draw(now)
  expect(rowOf(draw3.blocks, blockId).field?.buttons.map(b => b.label)).toEqual(['Discard', 'Send'])

  // Keys typed while the field is open are not taken by the list.
  expect(pressKey('?', draw3.blocks, cx)).toBe(false)
  expect(pressKey('1', draw3.blocks, cx)).toBe(false)

  // Escape closes the field while preserving the draft, then Discard clears it.
  expect(pressKey('escape', draw3.blocks, cx)).toBe(true)
  expect(list.typing).toBeNull()
  expect(list.drafts.get(blockId)).toBe('Use v0.10.0 RC1')

  const replyBtn = rowOf(draw(now).blocks, blockId).buttons.find(b => b.label === 'Reply')
  if (!replyBtn) throw new Error('no Reply button')
  list.handleButton(replyBtn, cx)
  expect(list.typing).toBe(blockId)
  const discardBtn = rowOf(draw(now).blocks, blockId).field?.buttons.find(b => b.label === 'Discard')
  if (!discardBtn) throw new Error('no Discard button')
  list.handleButton(discardBtn, cx)
  expect(list.typing).toBeNull()
  expect(list.drafts.has(blockId)).toBe(false)

  // Pressing the ask's row opens it, and Reply opens its field in place.
  const closedDraw = draw(now)
  const rowIds = closedDraw.blocks.filter(b => b.kind === 'row' && b.isSelectable).map(b => b.id)
  expect(rowIds).toContain(blockId)
  expect(pressKey('j', closedDraw.blocks, cx)).toBe(true)
  expect(list.selectedKey).toBe(rowIds[0] ?? null)
  list.selectRow(blockId, cx)
  const rowReplyBtn = rowOf(draw(now).blocks, blockId).buttons.find(b => b.label === 'Reply')
  if (!rowReplyBtn) throw new Error('no Reply button')
  list.handleButton(rowReplyBtn, cx)
  expect(list.selectedKey).toBe(blockId)
  expect(list.typing).toBe(blockId)
  expect(rowOf(draw(now).blocks, blockId).field?.rowId).toBe(blockId)

  // Failed send (not-taken) preserves draft and records pressError.
  list.editDraft(blockId, 'Keep this reply', cx)
  writeResult = 'disk full'
  list.sendDraft(blockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(list.drafts.get(blockId)).toBe('Keep this reply')
  expect(list.pressErrors.has(blockId)).toBe(true)

  writeResult = null
  writes.length = 0
  const sendAt = Date.now()
  list.sendDraft(blockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(list.drafts.get(blockId)).toBe('Keep this reply')
  const sentPress = writes.find(w => w.path.includes('/inbox/presses/s-wrk/'))
  expect(sentPress).toBeDefined()
  const parsed = pressFile(sentPress!.text)
  expect(parsed.ok && 'when' in parsed.file).toBe(true)
  if (!parsed.ok || !('when' in parsed.file)) throw new Error('expected PressFile')
  expect(parsed.file.press).toEqual({ action: 'type', id: 'q-open', text: 'Keep this reply' })
  expect(
    parsed.file.when?.some(
      w =>
        w.kind === 'expires-at' &&
        w.at >= sendAt + REMOTE_PRESS_EXPIRY_MS &&
        w.at <= Date.now() + REMOTE_PRESS_EXPIRY_MS,
    ),
  ).toBe(true)

  // Finding Reply: unsure (unknown) write preserves draft and records error; valid write sends { action: 'type', id: 'f1' }.
  const findBlockId = 'scoped:herdr:local:s-wrk/f1'
  list.expandedFolds.add('all-finds')
  list.selectRow(findBlockId, cx)
  const findReplyBtn = rowOf(draw(now, 'findings').blocks, findBlockId).buttons.find(b => b.label === 'Reply')
  if (!findReplyBtn) throw new Error('no Reply button')
  list.handleButton(findReplyBtn, cx)
  list.editDraft(findBlockId, 'I fixed the rail', cx)
  writeResult = { unsure: 'ssh timeout' }
  list.sendDraft(findBlockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(list.drafts.get(findBlockId)).toBe('I fixed the rail')
  expect(list.pressErrors.get(findBlockId)).toBe('Remote host did not confirm write.')

  const freshController = new ScopeController(placesOn(calls, io, () => io))
  freshController.init(false, () => true, cx)
  freshController.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 't-wrk',
        labels: { [SESSION_LABEL]: 's-wrk', [HOME_LABEL]: '/app', 'fleet.parent': 't-meta', 'inbox.title': 'Worker' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    cx,
    now,
  )
  await freshController.provider.refresh(NO_WAIT, false, now)
  const fresh = listOn(freshController, groupScope('herdr:local:s-meta'))
  fresh.list.expandedFolds.add('all-finds')
  fresh.list.selectRow(findBlockId, cx)
  const freshFindReply = rowOf(fresh.draw(now, 'findings').blocks, findBlockId).buttons.find(b => b.label === 'Reply')
  if (!freshFindReply) throw new Error('no Reply button')
  fresh.list.handleButton(freshFindReply, cx)
  fresh.list.editDraft(findBlockId, 'I fixed the rail', cx)
  writeResult = null
  writes.length = 0
  fresh.list.sendDraft(findBlockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  const findPress = writes.find(w => w.path.includes('/inbox/presses/s-wrk/'))
  const findParsed = pressFile(findPress!.text)
  expect(findParsed.ok && 'press' in findParsed.file ? findParsed.file.press : null).toEqual({
    action: 'type',
    id: 'f1',
    text: 'I fixed the rail',
  })
})

test('Ask rows of other sessions on a coordinator’s page open and close in place, answer by letter keys, and hand the selection on when they go', async () => {
  const now = 1_700_000_000_000
  const writes: { path: string; text: string }[] = []
  const question = (id: string, ask: string, options: string[], rec: string | null) => ({
    id,
    kind: 'question' as const,
    label: id,
    ask,
    context: `Context for ${id}`,
    options,
    rec,
    helps: [],
    turn: 1,
    at: now - 500,
    from: 'record' as const,
  })
  const task = { ...question('q3', 'Tag the release', [], null), kind: 'task' as const }
  const envelope = (sessionId: string, terminal: string, items: unknown[], writtenAt: number) => {
    const session = emptySession()
    return JSON.stringify(
      herdrEnvelope(
        { host: 'claude-code', agent: 'Claude', sessionId, terminal, writtenAt, remoteActions: [...REMOTE_ACTIONS] },
        { ...session, ledger: { ...session.ledger, items } } as typeof session,
      ),
    )
  }
  const allItems = [
    question('q1', 'Which release plan?', ['Ship', 'Hold', 'Split'], 'Ship'),
    question('q2', 'Keep the flag?', ['Yes', 'No'], null),
    task,
  ]
  const files = new Map<string, string>([
    ['/app/inbox/sessions/s-meta.json', envelope('s-meta', 't-meta', [], now)],
    ['/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk', allItems, now)],
  ])
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async (path: string, text: string) => {
      writes.push({ path, text })
      return null
    },
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  let clock = now
  const io = {
    now: () => clock,
    random: () => 0.25,
    write: async (path: string, text: string) => {
      writes.push({ path, text })
      return null
    },
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  type TestCx = {
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: () => { cancel(): void }; after: () => { cancel(): void } }
  }
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  }
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init(false, () => true, cx)
  controller.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 't-wrk',
        labels: { [SESSION_LABEL]: 's-wrk', [HOME_LABEL]: '/app', 'fleet.parent': 't-meta', 'inbox.title': 'Worker' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const { list, draw, pressKey } = listOn(controller, groupScope('herdr:local:s-meta'))

  const [q1, q2, q3] = ['q1', 'q2', 'q3'].map(id => `scoped:herdr:local:s-wrk/${id}`)
  if (!q1 || !q2 || !q3) throw new Error('missing ask ids')
  const rowOf = (drawn: ReturnType<typeof draw>, id: string) => {
    const row = drawn.blocks.find(b => b.id === id)
    if (row?.kind !== 'row') throw new Error(`no row ${id}`)
    return row
  }
  const press = (key: string) => {
    return pressKey(key, draw(now).blocks, cx, { focusTerminal() {} })
  }
  const lastPress = async () => {
    await new Promise(resolve => setTimeout(resolve, 10))
    const parsed = pressFile(writes.filter(w => w.path.includes('/inbox/presses/s-wrk/')).at(-1)?.text ?? '')
    return parsed.ok && 'press' in parsed.file ? parsed.file.press : null
  }

  const closed = draw(now)
  expect(closed.blocks.filter(b => b.kind === 'row').map(b => b.id)).toEqual([q1, q2, q3])
  expect(rowOf(closed, q2).buttons).toEqual([])

  list.selectRow(q1, cx)
  const open = draw(now)
  const openQ1 = rowOf(open, q1)
  expect(openQ1.buttons.map(b => b.hotkey)).toEqual(['a', 'b', 'c', 't', 'e', null, 'x'])
  expect(openQ1.body.length).toBeGreaterThan(0)

  expect(press('c')).toBe(true)
  expect(await lastPress()).toEqual({ action: 'answer', id: 'q1', option: 'Split' })
  expect(
    draw(now)
      .blocks.filter(b => b.kind === 'row')
      .map(b => b.id),
  ).toEqual([q2, q3])
  expect(list.selectedKey).toBe(q2)
  expect(press('z')).toBe(true)
  expect(rowOf(draw(now), q2)).toMatchObject({ isCollapsed: true, buttons: [] })
  list.toggleCollapse(q2, cx)
  expect(rowOf(draw(now), q2).buttons.length).toBeGreaterThan(0)
  list.toggleCollapse(q2, cx)
  expect(rowOf(draw(now), q2)).toMatchObject({ isCollapsed: true, buttons: [] })

  list.selectRow(q3, cx)
  expect(rowOf(draw(now), q3).buttons.map(b => [b.label, b.hotkey])).toEqual([
    ['Done', 'd'],
    ['Reply', 't'],
    ['Explain', 'e'],
    ['Go to terminal', null],
    ['Dismiss', 'x'],
  ])
  expect(press('x')).toBe(true)
  expect(await lastPress()).toEqual({ action: 'dismiss', id: 'q3' })
  expect(
    draw(now)
      .blocks.filter(b => b.kind === 'row')
      .map(b => b.id),
  ).toEqual([q2])

  clock = now + GIVE_UP_MS
  await controller.provider.refresh(NO_WAIT, false, clock)
  expect(
    draw(clock)
      .blocks.filter(b => b.kind === 'row')
      .map(b => b.id),
  ).toEqual([q2, q1, q3])

  list.selectRow(q2, cx)
  draw(clock)
  clock += 1000
  files.set('/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk', [allItems[0], task], clock))
  await controller.provider.refresh(NO_WAIT, false, clock)
  const afterGone = draw(clock)
  expect(afterGone.blocks.filter(b => b.kind === 'row').map(b => b.id)).toEqual([q1, q3])
  expect(list.selectedKey).toBe(q1)
  expect(rowOf(afterGone, q1).isSelected).toBe(true)

  clock += 1000
  files.set('/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk', [allItems[0]], clock))
  await controller.provider.refresh(NO_WAIT, false, clock)
  draw(clock)
  expect(list.selectedKey).toBe(q1)
})
