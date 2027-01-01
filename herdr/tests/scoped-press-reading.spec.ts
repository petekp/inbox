import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { drawAllScreen } from '../src/draw-all'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { RowClock } from '../src/row-clock'
import { NO_WAIT } from './host-tasks'

test('a coordinator’s page and All name each session, child sessions included, whose host is not reading presses, send you to it for the fix, and redraw without it once it reads them again', async () => {
  const now = 1_700_000_000_000
  const envelope = (sid: string, isNotTakingPresses: boolean) =>
    JSON.stringify({
      ...herdrEnvelope(
        { host: 'claude-code', agent: 'Claude', sessionId: sid, terminal: `t-${sid}`, writtenAt: now },
        emptySession(),
      ),
      ...(isNotTakingPresses && { isNotTakingPresses: true }),
    })
  const files = new Map([
    ['/app/inbox/sessions/lead.json', envelope('lead', false)],
    ['/app/inbox/sessions/helper.json', envelope('helper', true)],
  ])
  const io = {
    now: () => now,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  const labels = (sid: string) => ({ [SESSION_LABEL]: sid, [HOME_LABEL]: '/app' })
  provider.syncTerminals(
    [
      {
        address: 't-lead',
        title: 'Lead',
        labels: labels('lead'),
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
      {
        address: 't-helper',
        title: 'Helper',
        labels: { ...labels('helper'), 'fleet.parent': 't-lead' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    now,
  )
  await provider.refresh(NO_WAIT, false, now)
  const view = buildScopedView({ summaries: provider.list(now).summaries, scope: { kind: 'all' } })
  expect(view.status.nodes.map(n => n.sessionKey)).toEqual(['herdr:local:lead'])
  const draw = drawAllScreen({
    view,
    selectedKey: null,
    expandedFolds: new Set(),
    clock: new RowClock(now),
    lookup: k => provider.entryOf(k),
  })
  expect(draw.banners).toEqual([
    {
      id: 'not-taking-presses',
      kind: 'not-taking-presses',
      tone: 'warning',
      lead: "Helper isn't picking up what you press here.",
      body: 'Go to it to see how to fix it.',
      sessionKeys: ['herdr:local:helper'],
    },
  ])

  const later = now + 3_000
  files.set('/app/inbox/sessions/helper.json', envelope('helper', false).replace(`${now}`, `${later}`))
  let redraws = 0
  await provider.refresh(NO_WAIT, false, later, { changed: () => (redraws += 1) })
  expect(redraws).toBeGreaterThan(0)
  const laterView = buildScopedView({ summaries: provider.list(later).summaries, scope: { kind: 'all' } })
  const laterDraw = drawAllScreen({
    view: laterView,
    selectedKey: null,
    expandedFolds: new Set(),
    clock: new RowClock(later),
    lookup: k => provider.entryOf(k),
  })
  expect(laterDraw.banners).toEqual([])
})
