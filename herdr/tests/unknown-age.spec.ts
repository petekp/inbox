import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { sessionSummaryOf } from '../../core/remote/summary'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { drawScopedScreen } from '../src/draw-scoped'
import { RowClock } from '../src/row-clock'

test('Herdr scoped Asks and Status omit age when a dialog ask has no known timestamp and sort it first in Needs you now', () => {
  const now = 1_700_000_000_000
  const s = emptySession()
  s.presence.lastReplyAt = now - 106 * 60_000
  const v = sessionView(s, now, SETTLED_MS, NO_HOLDS, {}, false)
  const dlgSummary = sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's-dlg'),
    sessionId: 's-dlg',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Dialog test',
    project: '/repo',
    agent: 'Claude',
    writtenAt: now,
    session: s,
    view: v,
    openDialog: { kind: 'permission', text: 'git status' },
    remoteActions: ['resume'],
  })
  const stopped = emptySession()
  stopped.stop = { kind: 'billing', detail: 'limit', apiError: null, resets: null, at: now - 30_000 }
  const stoppedView = sessionView(stopped, now, SETTLED_MS, NO_HOLDS, {}, false)
  const stopSummary = sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's-stop'),
    sessionId: 's-stop',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Stopped test',
    project: '/repo',
    agent: 'Claude',
    writtenAt: now,
    session: stopped,
    view: stoppedView,
    remoteActions: ['resume'],
  })
  const scoped = buildScopedView({ summaries: [stopSummary, dlgSummary], scope: { kind: 'all' }, mode: 'desktop' })

  const asks = drawScopedScreen({
    view: scoped,
    tab: 'needsYou',
    selectedKey: null,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  const rows = asks.blocks.filter(b => b.kind === 'row')
  const first = rows[0]
  const second = rows[1]
  expect(first?.kind === 'row' ? first.title : '').toBe('Allow git status?')
  expect(first?.kind === 'row' ? first.mark : null).toEqual({ text: '◆', tone: 'needsYou', isRunning: false })
  expect(first?.kind === 'row' ? first.age : 'missing').toBeNull()
  expect(second?.kind === 'row' ? second.mark : null).toEqual({ text: '!', tone: 'error', isRunning: false })
  expect(asks.selectedKey).toBe(first?.id ?? null)
  expect(first?.kind === 'row' && first.body.some(l => l.text === "Allow or deny it in Claude's dialog.")).toBe(true)

  const status = drawScopedScreen({
    view: scoped,
    tab: 'overview',
    selectedKey: null,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  const statusAskRow = status.blocks.find(b => b.kind === 'row' && b.title === 'Allow git status?')
  expect(statusAskRow?.kind === 'row' ? statusAskRow.age : 'missing').toBeNull()
  expect(statusAskRow?.kind === 'row' ? statusAskRow.mark : null).toEqual({
    text: '◆',
    tone: 'needsYou',
    isRunning: false,
  })
})
