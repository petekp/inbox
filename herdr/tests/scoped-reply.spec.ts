import { expect, test } from 'bun:test'

import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { placesOn } from '../src/place'
import { ScopeController } from '../src/scope-controller'

test('Herdr pinned scopes support inline Reply across Asks, Status, and Findings with draft preservation and remote expiry', async () => {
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
    timer: { every: () => { cancel(): void } }
  }
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: () => ({ cancel() {} }) },
  }

  const controller = new ScopeController(
    placesOn(calls, io, () => io),
    {
      onField: isMove => fieldCalls.push(isMove),
    },
  )
  controller.init({ scope: 'fleet:herdr:local:s-meta' }, false, () => true, cx)
  controller.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-wrk',
        labels: { [SESSION_LABEL]: 's-wrk', [HOME_LABEL]: '/app', 'fleet.parent': 't-meta', 'inbox.title': 'Worker' },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    false,
    cx,
    now,
  )
  await controller.provider.refresh(async () => undefined, false, now)

  // Open Reply field via hotkey 't' on Asks.
  const draw1 = controller.draw(null, now)
  const blockId = 'scoped:herdr:local:s-wrk/q-open'
  expect(controller.handleKey('t', draw1.tabs, draw1.blocks, cx, { leave() {} })).toBe(true)
  expect(controller.typing).toBe(blockId)
  expect(fieldCalls).toEqual([true])

  // Empty draft offers Cancel + Send; typing switches Cancel -> Discard.
  const draw2 = controller.draw(null, now)
  const typingRowEmpty = draw2.blocks.find(b => b.id === blockId)
  expect(typingRowEmpty?.kind === 'row' ? typingRowEmpty.buttons : []).toEqual([])
  expect(typingRowEmpty?.kind === 'row' ? typingRowEmpty.field?.buttons.map(b => b.label) : []).toEqual([
    'Cancel',
    'Send',
  ])

  controller.editDraft(blockId, 'Use v0.10.0 RC1', cx)
  const draw3 = controller.draw(null, now)
  const typingRowDraft = draw3.blocks.find(b => b.id === blockId)
  expect(typingRowDraft?.kind === 'row' ? typingRowDraft.field?.buttons.map(b => b.label) : []).toEqual([
    'Discard',
    'Send',
  ])

  // Typing '?' or '1' while field is open does NOT trigger Help or tab switches.
  expect(controller.handleKey('?', draw3.tabs, draw3.blocks, cx, { leave() {} })).toBe(false)
  expect(controller.handleKey('1', draw3.tabs, draw3.blocks, cx, { leave() {} })).toBe(false)
  expect(controller.isHelpShown).toBe(false)
  expect(controller.tab).toBe('needsYou')

  // Escape closes the field while preserving the draft, then Discard clears it.
  expect(controller.handleKey('escape', draw3.tabs, draw3.blocks, cx, { leave() {} })).toBe(true)
  expect(controller.typing).toBeNull()
  expect(controller.drafts.get(blockId)).toBe('Use v0.10.0 RC1')

  const draw4 = controller.draw(null, now)
  const replyBtn =
    draw4.blocks.find(b => b.id === blockId)?.kind === 'row'
      ? (
          draw4.blocks.find(b => b.id === blockId) as Extract<(typeof draw4.blocks)[number], { kind: 'row' }>
        ).buttons.find(b => b.label === 'Reply')
      : undefined
  controller.handleButton(replyBtn!, cx)
  expect(controller.typing).toBe(blockId)
  const draw5 = controller.draw(null, now)
  const discardBtn = (
    draw5.blocks.find(b => b.id === blockId) as Extract<(typeof draw5.blocks)[number], { kind: 'row' }>
  ).field!.buttons.find(b => b.label === 'Discard')!
  controller.handleButton(discardBtn, cx)
  expect(controller.typing).toBeNull()
  expect(controller.drafts.has(blockId)).toBe(false)

  // On the Status tab, pressing the ask's row opens it, and Reply opens its field in place.
  controller.pickTab('overview', cx)
  const closedDraw = controller.draw(null, now)
  const statusRowIds = closedDraw.blocks.filter(b => b.kind === 'row' && b.isSelectable).map(b => b.id)
  expect(statusRowIds).toContain(blockId)
  expect(controller.handleKey('j', closedDraw.tabs, closedDraw.blocks, cx, { leave() {} })).toBe(true)
  expect(controller.selectedKey).toBe(statusRowIds[0] ?? null)
  controller.selectRow(blockId, cx)
  const statusDraw = controller.draw(null, now)
  const statusAsk = statusDraw.blocks.find(b => b.id === blockId)
  const statusReplyBtn = statusAsk?.kind === 'row' ? statusAsk.buttons.find(b => b.label === 'Reply') : undefined
  expect(statusReplyBtn).toBeDefined()
  controller.handleButton(statusReplyBtn!, cx)
  expect(controller.tab).toBe('overview')
  expect(controller.selectedKey).toBe(blockId)
  expect(controller.typing).toBe(blockId)
  const typingDraw = controller.draw(null, now)
  const typingAsk = typingDraw.blocks.find(b => b.id === blockId)
  expect(typingAsk?.kind === 'row' ? typingAsk.field?.rowId : null).toBe(blockId)

  // Failed send (not-taken) preserves draft and records pressError.
  controller.editDraft(blockId, 'Keep this reply', cx)
  writeResult = 'disk full'
  controller.sendDraft(blockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(controller.drafts.get(blockId)).toBe('Keep this reply')
  expect(controller.pressErrors.has(blockId)).toBe(true)

  // Successful send writes press file with { action: 'type', text } and 2-min expiry and clears draft.
  writeResult = null
  writes.length = 0
  const sendAt = Date.now()
  controller.sendDraft(blockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(controller.drafts.has(blockId)).toBe(false)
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
  controller.pickTab('findings', cx)
  const findsDraw = controller.draw(null, now)
  const findBlockId = 'scoped:herdr:local:s-wrk/f1'
  const findRow = findsDraw.blocks.find(b => b.id === findBlockId)
  const findReplyBtn = findRow?.kind === 'row' ? findRow.buttons.find(b => b.label === 'Reply') : undefined
  expect(findReplyBtn).toBeDefined()
  controller.handleButton(findReplyBtn!, cx)
  controller.editDraft(findBlockId, 'I fixed the rail', cx)
  writeResult = { unsure: 'ssh timeout' }
  controller.sendDraft(findBlockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(controller.drafts.get(findBlockId)).toBe('I fixed the rail')
  expect(controller.pressErrors.get(findBlockId)).toBe('Remote host did not confirm write.')

  const freshController = new ScopeController(placesOn(calls, io, () => io))
  freshController.init({ scope: 'fleet:herdr:local:s-meta' }, false, () => true, cx)
  freshController.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-wrk',
        labels: { [SESSION_LABEL]: 's-wrk', [HOME_LABEL]: '/app', 'fleet.parent': 't-meta', 'inbox.title': 'Worker' },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    false,
    cx,
    now,
  )
  await freshController.provider.refresh(async () => undefined, false, now)
  freshController.pickTab('findings', cx)
  const freshFinds = freshController.draw(null, now)
  const freshFindRow = freshFinds.blocks.find(b => b.id === findBlockId)
  const freshFindReply = freshFindRow?.kind === 'row' ? freshFindRow.buttons.find(b => b.label === 'Reply') : undefined
  freshController.handleButton(freshFindReply!, cx)
  freshController.editDraft(findBlockId, 'I fixed the rail', cx)
  writeResult = null
  writes.length = 0
  freshController.sendDraft(findBlockId, cx)
  await new Promise(resolve => setTimeout(resolve, 10))
  const findPress = writes.find(w => w.path.includes('/inbox/presses/s-wrk/'))
  const findParsed = pressFile(findPress!.text)
  expect(findParsed.ok && 'press' in findParsed.file ? findParsed.file.press : null).toEqual({
    action: 'type',
    id: 'f1',
    text: 'I fixed the rail',
  })
})
