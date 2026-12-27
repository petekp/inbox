import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { writeFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionView } from '../../core/view/session-view'
import { follow } from '../../core/view/ui-controller-tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { LOOK, question, sessionWith } from '../../tests/ui-controller-helpers'
import { readRollout, turnIn } from '../../codex/src/transcript'
import { updateState } from '../../codex/src/state'
import { makeDesktopServer, CONV_META } from '../../antigravity/tests/desktop-world'
import { agyStore } from '../../antigravity/src/state'
import { readTranscriptSteps } from '../../antigravity/src/transcript-file'
import { conversationTurns } from '../../antigravity/src/transcript'
import { flattenConversation } from '../../core/domain/conversation'
import { screenOf, onRow, style } from '../../omp/tests/panel-harness'
import { render } from '../../omp/src/panel'
import { demoScreen, uiOn } from '../../herdr/tests/fixtures'
import { tabBlocks } from '../../herdr/src/draw'
import { projectInbox, finalizeSessionSnapshot } from '../../exact/bridge/inbox-projection'
import { NO_VIEW_PREFERENCES } from '../../exact/bridge/collapse-view'
import { loadCachedInbox } from '../../exact/client-cache'
import { advanceSelection } from '../../exact/tools/selection-rules'

const now = 1_700_000_000_000
const task = __TASK__
const folder = process.argv[2]
const items = Array.from({ length: 100 }, (_, i) => question(`i${i + 1}`, now - 15000 - i * 500))
const session = sessionWith({ items })
const ids = items.map(item => item.id)
const lines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n'

async function codexRead() {
  const path = join(folder, 'rollout.jsonl')
  const event = (type, turn_id) => ({ type: 'event_msg', payload: { type, turn_id } })
  const message = (role, text) => ({
    type: 'response_item',
    payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
  })
  const exchanges = Array.from({ length: 820 }, (_, i) => [
    event('task_started', 't' + i),
    message('user', 'Look into task ' + i + ' ' + 'A'.repeat(160)),
    message('assistant', 'Completed task ' + i + ' ' + 'B'.repeat(540)),
    event('task_complete', 't' + i),
  ])
  await writeFile(path, lines(exchanges.flat()))
  return async () => {
    const out = task === 'codex-turn' ? await turnIn(path, 't819') : await readRollout(path, '/sample')
    if (!(out?.conversation ?? out?.texts?.join(' '))?.includes('Completed task 819'))
      throw Error('Missing last Codex turn')
    return out
  }
}

async function agyRead() {
  const path = join(folder, 'transcript.jsonl')
  const rows = Array.from({ length: 820 }, (_, i) => [
    {
      step_index: 2 * i,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      content: 'Look into task ' + i + ' ' + 'A'.repeat(160),
    },
    {
      step_index: 2 * i + 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      content: 'Completed task ' + i + ' ' + 'B'.repeat(540),
    },
  ])
  await writeFile(path, lines(rows.flat()))
  return async () => {
    const steps = await readTranscriptSteps(path, 512 * 1024, message => {
      throw Error(message)
    })
    if (steps?.at(-1)?.index !== 1639) throw Error('Missing last Antigravity step')
    return flattenConversation(conversationTurns(steps))
  }
}

async function agyPoll() {
  const path = join(folder, 'pending.jsonl')
  const rows = Array.from({ length: 1500 }, (_, i) => ({
    step_index: i,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    content: 'Checking step ' + i,
    tool_calls: [{ name: 'list_dir', args: { path: '/sample' } }],
  }))
  await writeFile(path, lines(rows))
  await utimes(path, (now - 9000) / 1000, (now - 9000) / 1000)
  const id = 'sample'
  const host = await makeDesktopServer([], { dir: folder, clock0: now })
  await agyStore.updateState(
    folder,
    id,
    s => ({
      ...s,
      ledger: sessionWith({ items: items.slice(0, 10) }).ledger,
      transcriptPath: path,
      turnStartStep: 0,
      presence: { ...s.presence, isTurnRunning: true, turnStartedAt: now - 12000 },
    }),
    () => now,
  )
  const read = async () => {
    const result = await host.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: id })
    const view = result?.result?.structuredContent
    if (view?.needsYou?.count !== 10 || !view.source.session.presence.isTurnRunning)
      throw Error('Missing active Antigravity turn')
    return view.needsYou
  }
  return Object.assign(read, {
    verify: async () => {
      const end = {
        step_index: rows.length,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'Complete.',
      }
      await writeFile(path, lines([end]))
      await utimes(path, (now - 9000) / 1000, (now - 9000) / 1000)
      await host.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: id })
      if ((await agyStore.readState(folder, id)).presence.isTurnRunning)
        throw Error('The final transcript step did not end the turn')
    },
    close: () => host.server.end(),
  })
}

async function exact() {
  const binding = {
    source: 'demo',
    socket: '/sample/socket',
    appHome: '/sample/home',
    session: 'fixture',
    terminal: 't1',
  }
  const source = {
    sessionId: binding.session,
    published: session,
    agent: 'Claude',
    signInHost: 'claude-code',
    name: 'Fixture',
    connected: true,
    waiting: true,
    writtenAt: now,
    fetching: false,
    reliable: true,
    canPublish: true,
    durable: true,
    actions: REMOTE_ACTIONS,
  }
  const project = async () => {
    const next = await projectInbox(binding, session, source, now, NO_HOLDS, NO_VIEW_PREFERENCES)
    const view = finalizeSessionSnapshot(next.snapshot, 'fixture', 'active', false)
    if (view.asks.length !== 100) throw Error('Incomplete Exact view')
    return { view, versions: next.versions, allowed: next.allowed }
  }
  if (task === 'exact') return project
  const { view } = await project()
  if (task === 'exact-select') {
    const place = {
      collapsed: ids.filter((_, i) => i % 2 === 1),
      reply: '',
      asksExpanded: '',
      findsExpanded: '',
      prsExpanded: '',
    }
    const before = { signature: 'old', askIds: [], findIds: [], prIds: [], askIndex: 0, findIndex: 0, prIndex: 0 }
    return () => advanceSelection(['new', view, place, before])
  }
  let saved
  let writes = 0
  const storage = {
    fs: {
      readFile: async () => {
        if (!saved) throw Error('No saved view')
        return saved
      },
      atomicWriteFile: async (_, bytes) => {
        saved = bytes
        writes++
      },
    },
  }
  let tick = now
  const load = () =>
    loadCachedInbox(storage, 'http://127.0.0.1:8877', view.key, async () => ({ ...view, serverNow: ++tick }))
  await load()
  if (!saved) throw Error('Exact fixture did not fit the cache')
  return Object.assign(load, {
    verify: async () => {
      const restored = await loadCachedInbox({ fs: storage.fs }, 'http://127.0.0.1:8877', view.key, async () => {
        throw Error('offline')
      })
      if (!restored.readOnly || restored.asks.length !== items.length)
        throw Error('The saved Exact view did not reopen')
      return { saved: new TextDecoder().decode(saved), writes, restored }
    },
  })
}

async function prepare() {
  if (task === 'core') {
    const ui = { ...freshUi(LOOK, 'findings'), shownSince: now - 20 }
    return () => {
      const view = sessionView(session, now, SETTLED_MS)
      return { view, step: follow(ui, view, { needsYou: ids }, now) }
    }
  }
  if (task === 'save') {
    await updateState(
      folder,
      'sample',
      s => ({ ...s, ...session }),
      () => now,
    )
    return () =>
      updateState(
        folder,
        'sample',
        s => ({ ...s, writtenAt: now }),
        () => now,
      )
  }
  if (task === 'omp') {
    const screen = screenOf({ view: sessionView(session, now, SETTLED_MS) })
    const ui = { ...onRow(items[0]), tab: 'needsYou' }
    return () => render(screen, ui, 80, now, style)
  }
  if (task === 'herdr') {
    const ui = uiOn('needsYou')
    return () => tabBlocks(demoScreen(session), ui)
  }
  if (task === 'codex' || task === 'codex-turn') return codexRead()
  if (task === 'antigravity') return agyRead()
  if (task === 'antigravity-poll') return agyPoll()
  if (task.startsWith('exact')) return exact()
  throw Error('Unknown operation ' + task)
}

const measure = await prepare()
const gc = typeof Bun === 'undefined' ? () => globalThis.gc() : () => Bun.gc(true)
const output = createHash('sha256')
function observe(value) {
  const json = JSON.stringify(value, (_, v) => (v instanceof Map ? [...v] : v))
  if (!json) throw Error('The benchmark produced no result')
  output.update(json).update('\n')
}

try {
  for (let i = 0; i < 12; i++) await measure()
  gc()
  const times = []
  let result
  const repetitions = 31
  for (let i = 0; i < repetitions; i++) {
    const start = performance.now()
    result = await measure()
    times.push(performance.now() - start)
    if (i + 1 < repetitions) observe(result)
  }
  gc()
  const heap = process.memoryUsage().heapUsed
  observe(result)
  const proof = await measure.verify?.()
  if (proof !== undefined) observe(proof)
  console.log('INBOX_BENCHMARK ' + JSON.stringify({ times, heap, result: output.digest('hex') }))
} finally {
  await measure.close?.()
}
