import assert from 'node:assert/strict'
import { test } from 'node:test'

import { makeServer as makeAntigravityServer } from '../../antigravity/src/server'
import { agyStore } from '../../antigravity/src/state'
import { contractSessions } from '../../tests/view-contract-sessions'
import { makeServer as makeCodexServer } from '../src/server'
import { updateState } from '../src/state'
import { tempDir } from './helpers'

const SEEDED = 1_800_000_000_000
const NOW = SEEDED + 7_000
const PAGE = '<html></html>'
const ID = 's1'
const LOAD_ERROR = 'server-handler.mjs: Unexpected end of input'

const HOST_FIELDS = ['source', 'supportsResume', 'pendingMessages', 'text']

type Source = { inputs: unknown; holds: unknown }
type Answer = { result: { structuredContent: Record<string, unknown> & { source: Source } } }

const sharedOf = (answer: unknown) => {
  const view = (answer as Answer).result.structuredContent
  const { inputs, holds } = view.source

  return {
    ...Object.fromEntries(Object.entries(view).filter(([field]) => !HOST_FIELDS.includes(field))),
    inputs,
    holds,
  }
}

const unanswered = () => new Promise<never>(() => undefined)

const viewCall = (tab: string, _meta: Record<string, unknown>) => ({
  jsonrpc: '2.0' as const,
  id: 1,
  method: 'tools/call',
  params: { name: 'inbox_view', arguments: { tab, shownSince: NOW - 60_000 }, _meta },
})

test('the Antigravity pane and the Codex tab get the same view of a session, but for what only one host has', async () => {
  for (const { name, session } of contractSessions(SEEDED, 'the agent')) {
    const [codexDir, antigravityDir] = [tempDir(), tempDir()]
    await updateState(codexDir, ID, s => ({ ...s, ...session, heard: { ...s.heard, startAt: SEEDED } }))
    await agyStore.updateState(
      antigravityDir,
      ID,
      s => ({ ...s, ...session }),
      () => NOW,
    )
    const codex = makeCodexServer({
      comparePage: '/plugin/compare-page.html',
      dir: codexDir,
      now: () => NOW,
      exec: unanswered,
      tabHtml: PAGE,
      fallbackCli: async () => 'codex',
      build: 'abc123def456',
      isNextBuild: true,
      loadError: () => LOAD_ERROR,
      isPluginFolderGone: () => true,
    })
    const antigravity = makeAntigravityServer({
      comparePage: '/plugin/compare-page.html',
      dir: antigravityDir,
      now: () => NOW,
      run: unanswered,
      tabHtml: PAGE,
      home: antigravityDir,
      version: 'test',
      agyPid: 1,
      activation: async () => ({ isHost: true, mode: 'desktop', process: '1-start', agyPath: null }),
      hcs: ['hc'],
      after: () => () => undefined,
      every: () => () => undefined,
      startedAt: NOW,
      about: () => ({
        serverBuild: 'abc123def456',
        isNextBuild: true,
        serverLoadError: LOAD_ERROR,
        isPluginFolderGone: true,
      }),
      log: () => undefined,
    })
    await antigravity.ready
    for (const tab of ['overview', 'needsYou', 'findings', 'prs']) {
      const drawn = await codex(viewCall(tab, { thread_id: ID }))
      const pane = await antigravity(viewCall(tab, { 'antigravity.google/conversation_id': ID }))
      assert.deepEqual(sharedOf(pane), sharedOf(drawn), `${name}, ${tab}`)
    }
  }
})
