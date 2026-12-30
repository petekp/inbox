import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { sessionSummaryOf } from '../../core/remote/summary'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { drawCoordinatorRows } from '../src/draw-coordinator'
import { RowClock } from '../src/row-clock'

test('Herdr scoped Asks omit age when a dialog ask has no known timestamp and sort it first in Needs you now', () => {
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
  const lead = sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's-lead'),
    sessionId: 's-lead',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Lead',
    project: '/repo',
    agent: 'Claude',
    role: 'coordinator',
    writtenAt: now,
    session: emptySession(),
    view: sessionView(emptySession(), now, SETTLED_MS, NO_HOLDS, {}, false),
    remoteActions: ['resume'],
  })
  const helpers = [stopSummary, dlgSummary].map(helper => ({ ...helper, explicitParentKey: lead.sessionKey }))
  const scoped = buildScopedView({
    summaries: [lead, ...helpers],
    scope: { kind: 'fleet', rootKey: lead.sessionKey },
    mode: 'desktop',
  })

  const asks = drawCoordinatorRows(
    { view: scoped, selectedKey: null, expandedFolds: new Set(), clock: new RowClock(now), lookup: () => undefined },
    lead.sessionKey,
    'needsYou',
  )
  const rows = asks.blocks.filter(b => b.kind === 'row')
  const first = rows[0]
  const second = rows[1]
  expect(first?.kind === 'row' ? first.title : '').toBe('Allow git status?')
  expect(first?.kind === 'row' ? first.mark : null).toEqual({ text: '◆', tone: 'needsYou', isRunning: false })
  expect(first?.kind === 'row' ? first.age : 'missing').toBeNull()
  expect(second?.kind === 'row' ? second.mark : null).toEqual({ text: '!', tone: 'error', isRunning: false })
  expect(asks.selectedKey).toBe(first?.id ?? null)
  expect(first?.kind === 'row' && first.body.some(l => l.text === "Answer in Claude's dialog.")).toBe(true)
})
