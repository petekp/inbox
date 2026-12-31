import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { askInPoints, fixtureSession } from './fixture-state'
import { isClientId } from '../../core/domain/client-features'
import type { ClientId } from '../../core/domain/client-features'
import { isHooksTrust } from '../../core/view/hooks-trust'
import { previewPageText } from '../../core/domain/option-previews'
import { isPicture } from '../../core/domain/point-pictures'
import { publishSession, pressDrainer, startedFile, startHerdrFile } from '../../core/remote/herdr-app'
import { pressFolder } from '../../core/remote/herdr'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { followCommandRows, movedLegacyCommands } from '../../core/runtime/command-store'
import { commandsOf, remoteReceipts } from '../../core/runtime/remote-command-state'
import { memoryViewerStores, remoteViewerReceipts } from '../../core/runtime/remote-viewers'
import { pruned } from '../../core/runtime/session-presses'
import { wakeAfterSettle } from '../../core/runtime/host-press'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import { memoryCommandStore } from '../../tests/memory-command-store'
import { fakeHostWith } from '../../tests/session-script'

const repo = resolve(import.meta.dir, '../..')
const root = resolve(process.env.INBOX_FIXTURE_ROOT ?? join(repo, '.scratch/exact-parity'))
const appHome = join(root, 'app-home')
const bin = join(root, 'bin')
const session = '11111111-1111-4111-8111-111111111111'
const port = Number(process.env.INBOX_PORT ?? 8880)
const requestedAgent = process.env.INBOX_FIXTURE_AGENT ?? 'claude-code'
if (!isClientId(requestedAgent)) throw new Error('Unknown fixture agent.')
const agentHost: ClientId = requestedAgent
const agentNames: Record<ClientId, string> = {
  'claude-code': 'Claude',
  codex: 'Codex',
  omp: 'omp',
  antigravity: 'Antigravity',
}
const agent = agentNames[agentHost]
const programs: Record<ClientId, string> = { 'claude-code': 'claude', codex: 'codex', omp: 'omp', antigravity: 'agy' }
const terminalTitle = process.env.INBOX_FIXTURE_LONG_AGES === '1' ? '✳ Release planning · Claude' : 'Release planning'
const isSharedTab = process.env.INBOX_FIXTURE_SHARED_TAB === '1'
const namesAnother = process.env.INBOX_FIXTURE_NAMES_ANOTHER === '1'
const otherSession = '22222222-2222-4222-8222-222222222222'
const otherTitle = 'Garden Planner'
const sharedTabLabels = { 'herdr.tab': 'tb1', where: 'visor / Docs work' }
const terminal = {
  address: 't1',
  created_ms: 1_700_000_000_000,
  name: 'sample-agent',
  title: terminalTitle,
  state: 'live',
  foreground: { argv: [programs[agentHost]] },
  status: { app: agentHost, state: process.env.INBOX_FIXTURE_OPEN_DIALOG === '1' ? 'blocked' : 'done' },
  labels: isSharedTab
    ? { 'inbox.session': session, ...sharedTabLabels }
    : { 'inbox.session': session, 'inbox.title': terminalTitle },
}
const terminals = isSharedTab
  ? [
      terminal,
      {
        ...terminal,
        address: 't2',
        title: 'Write the docs',
        labels: { 'inbox.session': 'neighbor', ...sharedTabLabels },
      },
    ]
  : namesAnother
    ? [
        terminal,
        {
          ...terminal,
          address: 't2',
          title: otherTitle,
          labels: { 'inbox.session': otherSession, 'inbox.title': otherTitle },
        },
      ]
    : [terminal]
await mkdir(bin, { recursive: true })
await mkdir(join(appHome, 'inbox/sessions'), { recursive: true })
await writeFile(
  join(bin, 'hc'),
  `#!${process.execPath}\nconst terminals=${JSON.stringify(terminals)};const terminal=terminals[0];\nfor await(const line of console){if(!line.trim())continue;const r=JSON.parse(line);const result=r.method==='terminal.list'?{terminals}:r.method==='machine.list'?{machines:[]}:terminal;console.log(JSON.stringify({jsonrpc:'2.0',id:r.id,result}));}\n`,
)
await chmod(join(bin, 'hc'), 0o700)
await writeFile(
  join(root, 'session-connection.json'),
  JSON.stringify({ session, terminal: 't1', socket: join(root, 'fixture.sock'), appHome }),
)
await writeFile(
  join(root, 'private-connection.json'),
  JSON.stringify({ origin: `http://127.0.0.1:${port}`, port, user: '' }),
)
process.env.PATH = `${bin}:${process.env.PATH}`
process.env.INBOX_RUNTIME_ROOT = root
process.env.XDG_STATE_HOME ??= join(root, 'state-home')
process.env.INBOX_EXPERIMENTAL_PROTOCOL ??= '2'
process.env.INBOX_DIST ??= join(repo, 'exact/dist')

let state = fixtureSession(Date.now())
if (process.env.INBOX_FIXTURE_STOPPED === '1')
  state.stop = {
    ...{ kind: 'api-error', apiError: { cause: 'overloaded', text: null }, detail: 'overloaded_error' },
    ...{ resets: null, at: Date.now() - 60_000 },
  }
if (process.env.INBOX_FIXTURE_LOST_TURN === '1') {
  const at = Date.now() - 60_000
  const activeTurn = { turn: state.presence.turnsStarted, runner: null, at, isLost: true as const }
  state.presence = { ...state.presence, isTurnRunning: false, lastReplyAt: at - 60_000, activeTurn }
}
if (process.env.INBOX_FIXTURE_LONG_AGES === '1') {
  const aged = state.ledger.items.find(item => item.kind === 'question')
  if (aged) {
    aged.at = Date.now() - 7 * 24 * 60 * 60_000
    aged.ask = 'Choose **gesture** for `exact` preview?'
    aged.recReason = 'Works cleanly with **touch** and `keyboard`.'
  }
  const finding = state.ledger.findings[0]
  if (finding) {
    finding.at = Date.now() - 3 * 60 * 60_000
    finding.title = 'Fix `shortAgo` on **scoped** findings'
  }
}
if (process.env.INBOX_FIXTURE_QUIET_STATUS === '1' && state.ledger.overview) {
  state.ledger.overview.quietCalls = 6
  state.ledger.overview.changedAt = Date.now() - 25 * 60_000
}
if (process.env.INBOX_FIXTURE_EMPTY_STATUS === '1') {
  state.ledger.overview = null
}
if (process.env.INBOX_FIXTURE_WORK_FOLD === '1' && state.ledger.overview) {
  const now = Date.now()
  for (let i = 0; i < 5; i++) {
    state.ledger.overview.serves[`extra-s${i}`] = 'none'
    state.ledger.overview.subjects.push({
      id: `extra-s${i}`,
      name: `Background task ${i + 1}`,
      text: i < 3 ? 'Running migration pass' : 'Waiting on CI signal',
      status: i < 3 ? 'working' : 'waits-on-other',
      createdAt: now - (i + 2) * 10 * 60_000,
      changedAt: now - (i === 0 ? 4 * 24 * 60 * 60_000 : (i + 1) * 10 * 60_000),
      closedAt: null,
      into: null,
      merged: null,
      was: null,
    })
  }
  state.ledger.overview.lastLookAt = now
}
const pointPictures = process.env.INBOX_FIXTURE_POINTS
if (pointPictures) {
  const files = (await readdir(pointPictures)).sort().map(name => join(pointPictures, name))
  askInPoints(state, files.filter(isPicture))
}
const noteFile = join(root, 'sample-note.txt')
await writeFile(noteFile, 'A private fixture note.')
if (!state.place) throw new Error('The fixture has no folder.')
state.place = { ...state.place, folder: root }
await writeFile(join(root, 'sample-reply.md'), 'Looks good.\n')
await writeFile(
  join(root, 'sample-comparison.html'),
  '<script>UNTRUSTED_FIXTURE_SCRIPT()</script><plaintext id="compare-data" hidden>' +
    JSON.stringify({
      pick: 'North',
      choices: [
        { name: 'North', summary: 'Default' },
        { name: 'South', summary: 'Alternative' },
      ],
    }),
)
const artifactTask = state.ledger.items.find(item => item.id === 'i17')!
artifactTask.turn = state.ledger.turn
artifactTask.helps = [
  { kind: 'run', command: 'npm run calibrate', name: 'calibration' },
  { kind: 'open', path: noteFile },
  { kind: 'open', path: join(root, 'sample-comparison.html') },
  { kind: 'terminal', command: `pbcopy < ${join(root, 'sample-reply.md')}`, name: null },
]
const setupTask = state.ledger.items.find(item => item.id === 'i18')
if (!setupTask) throw new Error('The fixture has no setup task.')
const setupFile = join(root, 'sample-setup.txt')
await writeFile(setupFile, 'A private fixture setup.')
setupTask.helps.push({ kind: 'copy', text: 'MODE=glance', name: 'setup line' }, { kind: 'open', path: setupFile })
const fileFinding = state.ledger.findings[0]
if (!fileFinding) throw new Error('The fixture has no finding.')
const findingFile = join(root, 'sample-finding.txt')
fileFinding.path = `${findingFile}:42`
await writeFile(findingFile, 'A private fixture finding.')
const previewQuestion = state.ledger.items.find(item => item.previewPage)
if (previewQuestion) {
  const compareTemplate = await readFile(join(repo, 'hooks/compare-page.html'), 'utf8')
  const previewPath = join(root, 'sample-previews.html')
  await writeFile(previewPath, previewPageText(compareTemplate, previewQuestion))
  previewQuestion.previewPage = previewPath
}
const otherQuestion = structuredClone(state.ledger.items.find(item => item.kind === 'question'))
if (namesAnother && otherQuestion) {
  state.ledger.items.unshift({
    ...structuredClone(artifactTask),
    id: 'i90',
    ask: `Answer ${otherTitle} tab: send invites to every volunteer?`,
    context: undefined,
    helps: [],
  })
  Object.assign(otherQuestion, {
    ...{ id: 'i91', ask: 'Should the invites go to every volunteer?', options: ['Everyone', 'New ones only'] },
    ...{ context: undefined, optionDescriptions: undefined, previewPage: undefined },
  })
}
let writes = Promise.resolve()
const commands = memoryCommandStore()
const viewers = memoryViewerStores()
const built = fakeHostWith({
  read: async () => state,
  update: change => {
    const next = writes.then(async () => {
      state = await movedLegacyCommands(
        commands,
        pruned(await change(state), Date.now(), viewers.peek(session)),
        () => undefined,
      )
      await followCommandRows(commands, session, state, () => undefined)
      const log = await commands.read()
      await writeFile(join(root, 'state.json'), JSON.stringify({ ...state, remoteCommands: log.commands }))
      return state
    })
    writes = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  },
  exclusive: async run => ({ acquired: true, value: await run() }),
})(async () => null)
built.host.now = () => Date.now()
built.host.settleWindowMs = SETTLED_MS
built.host.commands = commands
built.host.readDurable = async () => JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
built.host.deliver = async (_s, text) => {
  built.delivered.push(text)
  return { state: 'accepted', queuedId: null, isInTurn: true }
}
const files = {
  write: async (path: string, text: string) => {
    await mkdir(dirname(path), { recursive: true })
    let out = text
    if (process.env.INBOX_FIXTURE_TRIMMED === '1') {
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>
        if (parsed && typeof parsed === 'object' && 'format' in parsed)
          out = JSON.stringify({ ...parsed, trimmed: true })
      } catch {}
    }
    await writeFile(path, out)
  },
  move: rename,
  remove: async (path: string) => {
    await rm(path, { force: true })
  },
  removeFolder: async (path: string) => {
    await rm(path, { force: true, recursive: true })
  },
}
const fixtureHooksTrust = isHooksTrust(process.env.INBOX_FIXTURE_HOOKS_TRUST)
  ? process.env.INBOX_FIXTURE_HOOKS_TRUST
  : undefined
async function publish() {
  const log = await commandsOf(commands, state)
  await publishSession(
    files,
    appHome,
    {
      host: agentHost,
      agent,
      sessionId: session,
      terminal: 't1',
      writtenAt: Date.now(),
      remoteProtocol: 2,
      remoteActions: RESUMING_REMOTE_ACTIONS,
      remoteHistoryAfter: log.floor,
      receipts: remoteReceipts(log),
      viewers: remoteViewerReceipts(viewers.peek(session)),
      ...(process.env.INBOX_FIXTURE_OPEN_DIALOG === '1'
        ? {
            openDialog: 'permission' as const,
            openDialogText: `${agent} to run the tests`,
            openDialogCommand: 'npm test',
          }
        : {}),
      ...(process.env.INBOX_FIXTURE_SEND_HELD === '1' ? { isSendHeld: true } : {}),
      ...(fixtureHooksTrust ? { hooksTrust: fixtureHooksTrust } : {}),
    },
    state,
    () => {},
  )
}
/** The session that the added task names, with one question open. */
async function publishOther() {
  if (!namesAnother || !otherQuestion) return
  const empty = emptySession()
  await publishSession(
    files,
    appHome,
    {
      ...{ host: agentHost, agent, sessionId: otherSession, terminal: 't2', writtenAt: Date.now() },
      ...{ remoteProtocol: 2, remoteActions: RESUMING_REMOTE_ACTIONS, remoteHistoryAfter: 0 },
      ...{ receipts: {}, viewers: {} },
    },
    { ...empty, ledger: { ...empty.ledger, items: [otherQuestion] } },
    () => {},
  )
}
built.host.supportsResume = agentHost !== 'codex'
await built.host.update(s => s)
await publishOther()
await publish()
const fileHost = { ...built.host, viewers: viewers.of(session, () => void publish()) }
const drain = pressDrainer(
  { ...files, list: readdir, read: (path: string) => readFile(path, 'utf8') },
  async () => true,
  async (_id, file) => {
    const started = startedFile(await startHerdrFile(fileHost, file, session), () => void publish())
    await publish()
    return started
  },
  () => {},
)
/** Once a test writes `sample-other.txt`, the task that offers the note offers that file instead. */
async function followReplacedNote() {
  const replacement = join(root, 'sample-other.txt')
  const offersNote = state.ledger.items.some(item => item.helps.some(help => 'path' in help && help.path === noteFile))
  if (!offersNote || !(await Bun.file(replacement).exists())) return
  await built.host.update(s => ({
    ...s,
    ledger: {
      ...s.ledger,
      items: s.ledger.items.map(item => ({
        ...item,
        helps: item.helps.map(help =>
          'path' in help && help.path === noteFile ? { ...help, path: replacement } : help,
        ),
      })),
    },
  }))
}
let polling = false
const timer = setInterval(async () => {
  if (polling) return
  polling = true
  try {
    await drain(pressFolder(appHome, session), session)
    await wakeAfterSettle(built.host)
    await followReplacedNote()
    await publish()
  } catch (error) {
    console.error(error)
  } finally {
    polling = false
  }
}, 250)
process.once('exit', () => clearInterval(timer))
await import('../bridge/server')
