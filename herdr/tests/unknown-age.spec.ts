import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { sessionSummaryOf } from '../../core/remote/summary'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { drawScopedScreen } from '../src/draw-scoped'

test('Herdr scoped Asks and Status omit age when a dialog ask has no known timestamp', () => {
  const now = 1_700_000_000_000
  const s = emptySession()
  s.presence.lastReplyAt = now - 106 * 60_000
  const v = sessionView(s, now, SETTLED_MS, NO_HOLDS, {}, false)
  const summary = sessionSummaryOf({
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
  const scoped = buildScopedView({ summaries: [summary], scope: { kind: 'all' }, mode: 'desktop' })

  const asks = drawScopedScreen({ view: scoped, tab: 'needsYou', selectedKey: null, now, lookup: () => undefined })
  const askRow = asks.blocks.find(b => b.kind === 'row')
  expect(askRow?.kind === 'row' ? askRow.age : 'missing').toBeNull()

  const status = drawScopedScreen({ view: scoped, tab: 'overview', selectedKey: null, now, lookup: () => undefined })
  const statusAskRow = status.blocks.find(b => b.kind === 'row')
  expect(statusAskRow?.kind === 'row' ? statusAskRow.age : 'missing').toBeNull()
})
