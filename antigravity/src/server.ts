import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import type { StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { isAgentTool } from '../../core/runtime/tools'
import { MCP_TAB_ICONS, TAB_ADDRESS, TAB_MIME } from '../../core/view/mcp-tab'
import { addsTabPr } from '../../core/runtime/host-prs'
import { toolCallText } from '../../core/runtime/tool-answer'
import { withPreviewPages } from '../../core/runtime/preview-pages'
import type { PreviewPages } from '../../core/runtime/preview-pages'
import { recorded } from '../../core/runtime/session-presses'
import { reconcileUpdateStatus } from '../../core/runtime/session-host'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import type { LocalApply } from '../../node-host/local-presses'
import { stamped } from '../../node-host/mcp-tab'
import { makeBackground } from '../../node-host/background'
import type { Activation } from './activation'
import { agySessions } from './server-host'
import type { AgySessions, HostDeps } from './server-host'
import { followTerminal } from './server-terminal'
import type { EventStream } from './server-terminal'
import { agentSessionOf, conversationOf, HERDR_TOOLS, paneSessionOf } from './server-tools'
import { sidePane } from './side-pane'
import { callDesktopTool } from './desktop-host'
import { applyTurnEvent, withClock, withTerminalStatus } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import type { TerminalStatus } from './terminal-status'
import { readHcGet } from './terminal-status'
import { ANTIGRAVITY, ANTIGRAVITY_DESKTOP, OPEN_TOOL } from './texts'
import { NO_FOUND_PATHS } from '../../core/domain/record-input'
import { nodeFoundPaths } from '../../node-host/found-paths'

/** What `OPEN_TOOL` answers. Antigravity.app opens the pane as the first arrives. */
const OPENED = 'Inbox is open in the side pane.'
const NOT_OPENED = 'Inbox did not open.'

const CLOCK_MS = 1_000
const HC_GET_TIMEOUT_MS = 5_000
const ACTIVATION_RETRY_MS = 1_000
const ACTIVATION_RETRY_MAX_MS = 30_000
/** How long the session's end waits for saves, fetches and publishes in flight before the process exits. */
const END_WAIT_MS = 1_500

export type ServerDeps = HostDeps & {
  version: string
  activation: () => Promise<Activation>
  /** The `hc` binaries to try, in order. */
  hcs: readonly string[]
  /** Starts `hc events`. Without it, the server follows no terminal status. */
  spawn?: (args: string[]) => EventStream
  /** Runs `fn` every `ms`. Returns how to stop. */
  every: (ms: number, fn: () => void) => () => void
  /** Each session's previews pages. Without it, no page is written. */
  previewPages?: PreviewPages
  followHerdrPresses?: (apply: (sessionId: string, file: HerdrFile) => Promise<StartedFile>) => (() => void) | null
  followLocalPresses?: (apply: LocalApply) => (() => void) | null
  /** Calls `heard` with each session whose saved state changed, as when a hook saved it. */
  followSaves?: (heard: (sessionId: string) => void) => (() => void) | null
  followDesktopSaves?: (heard: (sessionId: string) => void) => (() => void) | null
  notify?: (message: Record<string, unknown>) => void
  herdrTerminal?: HerdrTerminal
  removeSummary?: (sessionId: string) => Promise<void>
  /** Deletes the inbox model's conversations an ended process left. */
  sweep?: () => Promise<void>
  /** Keeps the inbox's Herdr mod current and removes old published sessions, as `startInHerdrApp` says. */
  startInHerdr?: () => Promise<unknown>
  /** Single-file SEP-1865 MCP App HTML for Antigravity desktop's `aux_pane`. */
  tabHtml?: string
  devPage?: () => Promise<string | null>
  build?: string
  isNextBuild?: boolean
}

type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown> }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const text = (t: string) => ({ content: [{ type: 'text', text: t }] })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

type Running =
  | { mode: 'herdr'; sessions: AgySessions; terminal: string; hc: string | null; trackerPath: string }
  | { mode: 'desktop'; sessions: AgySessions }

/**
 * Answers one JSON-RPC message. `ready` resolves once activation decided, and the followers started when this process
 * runs the host. `end` is what the server does when agy closes its stdin.
 */
type Server = ((m: Message) => Promise<Record<string, unknown> | null>) & {
  ready: Promise<boolean>
  end(): Promise<void>
}

export function makeServer(given: ServerDeps): Server {
  const { onWrite } = given
  const deps = { ...given, onWrite: onWrite && (async (s: AgyState) => void onWrite(s).catch(() => undefined)) }
  const { dir, now } = deps
  const work = makeBackground()
  const tracked = <T>(p: Promise<T>): Promise<T> => {
    work.track(p)
    return p
  }
  const stops: (() => void)[] = []
  const prepared = new Set<string>()
  let ending: Promise<void> | null = null

  const hcGet = async (hc: string, terminal: string) =>
    deps.run([hc, 'get', terminal, '--json'], { cwd: '/', timeoutMs: HC_GET_TIMEOUT_MS }).catch(() => null)

  async function findHc(terminal: string): Promise<string | null> {
    for (const hc of deps.hcs) {
      const r = await hcGet(hc, terminal)
      if (r !== null && r.code !== UNSTARTABLE_CODE) return hc
    }

    return null
  }

  async function currentRoot(r: Extract<Running, { mode: 'herdr' }>): Promise<string | null> {
    const saved: unknown = await readFile(r.trackerPath, 'utf8')
      .then(t => JSON.parse(t))
      .catch(() => null)
    const root = isRecord(saved) ? saved.root : null

    return typeof root === 'string' && root !== '' ? root : null
  }

  function prepare(r: Running, id: string): void {
    if (prepared.has(id)) return
    prepared.add(id)
    work.track(reconcileUpdateStatus(r.sessions.storeOf(id)))
    if (r.mode === 'desktop') work.track(r.sessions.reconcileDesktopTurn(id))
    work.track(agyStore.pruneSessions(dir, id))
  }

  async function applyStatus(
    r: Extract<Running, { mode: 'herdr' }>,
    status: TerminalStatus,
    foregroundPid: number | null,
  ): Promise<void> {
    if (status.reading.state === 'unreadable')
      deps.log(`agy ${deps.version}: terminal status not read: ${JSON.stringify(status.reading.raw)}`)
    const id = await currentRoot(r)
    if (id === null) return
    prepare(r, id)
    const at = { now: now(), agyPid: deps.agyPid, foregroundPid }
    await r.sessions.changed(id, s => (s.endedAt === null ? withTerminalStatus(s, status, at) : s))
  }

  async function onStatus(r: Extract<Running, { mode: 'herdr' }>, status: TerminalStatus): Promise<void> {
    const got = r.hc === null ? null : await hcGet(r.hc, r.terminal)
    const foregroundPid = got?.code === 0 ? readHcGet(got.stdout).foregroundPid : null
    await applyStatus(r, status, foregroundPid)
  }

  let isTicking = false
  async function tick(r: Extract<Running, { mode: 'herdr' }>): Promise<void> {
    if (isTicking) return
    isTicking = true
    try {
      const id = await currentRoot(r)
      if (id === null) return
      prepare(r, id)
      const s = await r.sessions.storeOf(id).read()
      const isClockChange = s.endedAt === null && withClock(s, now()) !== s
      if (isClockChange) await r.sessions.changed(id, x => (x.endedAt === null ? withClock(x, now()) : x))
    } finally {
      isTicking = false
    }
  }

  const pane = sidePane({ notify: deps.notify, after: deps.after })
  const currentPage = async () => (await deps.devPage?.()) ?? deps.tabHtml ?? ''

  function follow(r: Running): void {
    const { sessions } = r
    if (r.mode === 'desktop') {
      const started = [
        deps.followLocalPresses?.((id, file, record) => tracked(sessions.onLocalPress(id, file, record))),
        (deps.followDesktopSaves ?? deps.followSaves)?.(id => work.track(sessions.heard(id))),
      ]
      for (const stop of started) if (stop) stops.push(stop)
      stops.push(sessions.stopDeliveries)
      return
    }
    const started = [
      deps.followHerdrPresses?.((id, file) => tracked(sessions.onHerdrFile(id, file))),
      deps.followLocalPresses?.((id, file, record) => tracked(sessions.onLocalPress(id, file, record))),
      deps.followSaves?.(id => work.track(sessions.heard(id))),
      deps.every(CLOCK_MS, () => work.track(tick(r))),
    ]
    const { spawn } = deps
    if (spawn) {
      const hcs = r.hc === null ? deps.hcs : [r.hc, ...deps.hcs.filter(hc => hc !== r.hc)]
      const startedWith = async (hc: string) => {
        r.hc = hc
        const got = await hcGet(hc, r.terminal)
        if (got?.code === 0) {
          const { status, foregroundPid } = readHcGet(got.stdout)
          await applyStatus(r, status, foregroundPid)
        }
      }
      const terminal = { spawn, hcs, terminal: r.terminal, after: deps.after, log: deps.log }
      const follower = {
        ...terminal,
        started: (hc: string) => tracked(startedWith(hc)),
        status: (s: TerminalStatus) => tracked(onStatus(r, s)),
      }
      started.push(followTerminal(follower))
    }
    for (const stop of started) if (stop) stops.push(stop)
    stops.push(sessions.stopDeliveries)
  }

  /** One activation check: the running host, null when this process does not run it, or why it could not decide. */
  async function activate(): Promise<Running | null | { undecided: string }> {
    const activation = await deps
      .activation()
      .catch((err: unknown): Activation => ({ isHost: false, why: message(err), isUndecided: true }))
    if (!activation.isHost) return 'isUndecided' in activation ? { undecided: activation.why } : null
    if (activation.mode === 'desktop') {
      const r: Running = {
        mode: 'desktop',
        sessions: agySessions(deps, { mode: 'desktop' }, work, {
          currentPage,
          process: activation.process,
          build: deps.build,
          isNextBuild: deps.isNextBuild,
        }),
      }
      if (ending === null) {
        if (deps.sweep) work.track(deps.sweep())
        follow(r)
      }
      return r
    }
    const { terminal } = activation
    const hc = await findHc(terminal)
    const target = { mode: 'herdr' as const, terminal, hc: () => r.hc }
    const trackerPath = join(dir, 'processes', `${activation.process}.json`)
    const r: Extract<Running, { mode: 'herdr' }> = {
      mode: 'herdr',
      sessions: agySessions(deps, target, work),
      terminal,
      hc,
      trackerPath,
    }
    if (ending === null) {
      if (deps.sweep) work.track(deps.sweep())
      if (deps.startInHerdr) work.track(deps.startInHerdr())
      follow(r)
    }

    return r
  }

  /** The newest activation check, which tools answer from while a retry waits. */
  let checked = activate()
  let stopRetry: (() => void) | null = null
  // The hook retries an undecided activation on its next run, and the server has to as well, or it lists no tools and
  // follows no presses for the rest of the agy process.
  let wasUndecided = false
  const ready: Promise<Running | null> = (async () => {
    for (let waitMs = ACTIVATION_RETRY_MS; ; waitMs = Math.min(waitMs * 2, ACTIVATION_RETRY_MAX_MS)) {
      const r = await checked
      if (r === null || !('undecided' in r)) {
        if (wasUndecided && r?.mode === 'desktop' && deps.notify) {
          deps.notify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
          deps.notify({ jsonrpc: '2.0', method: 'notifications/resources/list_changed' })
        }
        return r
      }
      wasUndecided = true
      if (ending !== null) return null
      if (waitMs === ACTIVATION_RETRY_MS)
        deps.log(`agy ${deps.version}: activation undecided, retrying: ${r.undecided}`)
      await new Promise<void>(resolve => {
        const cancel = deps.after(waitMs, resolve)
        stopRetry = () => (cancel(), resolve())
      })
      stopRetry = null
      if (ending !== null) return null
      checked = activate()
    }
  })()

  /** Opens the side pane as the agent first records a question or task, also one the inbox model had already added. */
  async function paneAtAnswer(r: Running, root: string, conversation: string, isFirstAsk: boolean): Promise<void> {
    if (!isFirstAsk || conversation !== root) return pane.stayAtAnswer(conversation, 'record')
    await pane.openAtAnswer(root, 'record', async () => {
      await r.sessions
        .storeOf(root)
        .update(s => ({ ...s, sidePaneOpened: true }))
        .catch((err: unknown) => deps.log(`the opened side pane was not saved: ${message(err)}`))
    })
  }

  /** Opens the side pane for the person's `/inbox`. A subagent's answer opens none, since no pane shows it. */
  async function openPane(params: unknown) {
    const conversation = conversationOf(params) ?? ''
    const isRoot = conversation !== '' && conversation === agentSessionOf(params, 'desktop')
    if (!isRoot) await pane.stayAtAnswer(conversation, OPEN_TOOL)
    const isOpening = isRoot && (await pane.openAtAnswer(conversation, OPEN_TOOL))

    return isOpening ? text(OPENED) : { ...text(NOT_OPENED), isError: true }
  }

  async function callTool(r: Running, name: string, args: Record<string, unknown>, params: unknown) {
    if (r.mode === 'desktop') {
      if (name === OPEN_TOOL) return openPane(params)
      if (name === 'inbox_view') pane.shown(paneSessionOf(params) ?? '')
      const reply = await callDesktopTool(name, args, params, {
        currentPage,
        prepare: id => prepare(r, id),
        sessions: r.sessions,
      })
      if (reply !== null) return reply
    }
    if (!isAgentTool(name)) return { ...text(`Unknown tool: ${name}`), isError: true }
    const id = agentSessionOf(params, r.mode) ?? (r.mode === 'herdr' ? await currentRoot(r) : null)
    if (id === null) return { ...text('Not done: this call names no conversation.'), isError: true }
    prepare(r, id)
    const place = deps.previewPages?.placeOf(id) ?? null
    const host = r.mode === 'desktop' ? ANTIGRAVITY_DESKTOP : ANTIGRAVITY
    let isFirstAsk = false
    const answer = await toolCallText(name, async () => {
      const [delegate, earlier, below, foundPaths] = await Promise.all([
        deps.delegate?.(id).catch(() => null) ?? null,
        name === 'record' ? agyStore.recordMatchesNow(args, now()) : [],
        name === 'record' ? (deps.asksBelow?.(args) ?? []) : [],
        name === 'record' ? nodeFoundPaths(args) : NO_FOUND_PATHS,
      ])
      let result = ''
      let isPrAdded = false
      let isAskRecorded = false
      const saved = await r.sessions.storeOf(id).update(s => {
        const changed = recorded(host, s, name, args, now(), TOOL_FIELDS, delegate, earlier, below, foundPaths)
        result = changed.result
        isPrAdded = addsTabPr(s, changed.state)
        isAskRecorded = changed.state.ledger.items.some(item => {
          const known = s.ledger.items.find(i => i.id === item.id)
          return known === undefined || known.reportedAt !== item.reportedAt
        })
        return withPreviewPages(changed.state, place)
      })
      if (place) await deps.previewPages?.write(place, saved.ledger)
      if (isPrAdded) {
        r.sessions.prsAsked(id, saved)
        r.sessions.fetchPrsNow(id)
      }
      isFirstAsk = isAskRecorded && saved.tabSeenAt === 0 && saved.sidePaneOpened !== true
      return result
    })
    if (r.mode === 'desktop' && name === 'record') await paneAtAnswer(r, id, conversationOf(params) ?? '', isFirstAsk)

    return text(answer)
  }

  const handle = async (m: Message) => {
    const { id, method, params } = m
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: deps.tabHtml
            ? { tools: { listChanged: true }, resources: { listChanged: true } }
            : { tools: {} },
          serverInfo: { name: 'inbox', version: deps.version, ...(deps.tabHtml ? { icons: MCP_TAB_ICONS } : {}) },
        })
      // While activation is undecided, the process most likely runs the host, so its tools are listed.
      case 'tools/list': {
        const r = await checked
        if (r === null) return ok({ tools: [] })
        const isDesktop = !('undecided' in r) && r.mode === 'desktop'
        return ok({ tools: isDesktop ? pane.tools() : HERDR_TOOLS })
      }
      case 'resources/list': {
        const r = await checked
        const hasTab = r !== null && !('undecided' in r) && r.mode === 'desktop' && Boolean(deps.tabHtml)
        return ok({ resources: hasTab ? [{ uri: TAB_ADDRESS, name: 'Inbox', mimeType: TAB_MIME }] : [] })
      }
      case 'resources/templates/list':
        return ok({ resourceTemplates: [] })
      case 'resources/read': {
        const r = await checked
        const hasTab = r !== null && !('undecided' in r) && r.mode === 'desktop' && Boolean(deps.tabHtml)
        if (!hasTab) return ok({ contents: [] })
        const asked = String(params?.uri ?? '')
        return ok({
          contents: [
            {
              uri: asked.startsWith('ui://inbox/') ? asked : TAB_ADDRESS,
              mimeType: TAB_MIME,
              text: stamped(await currentPage()),
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        })
      }
      case 'tools/call': {
        const r = await checked
        if (!r) return ok({ ...text('The inbox does not run in this agy process.'), isError: true })
        if ('undecided' in r)
          return ok({ ...text(`The inbox has not started in this agy process yet: ${r.undecided}.`), isError: true })
        const args = isRecord(params?.arguments) ? params.arguments : {}
        try {
          return ok(await callTool(r, String(params?.name ?? ''), args, params))
        } catch (err) {
          return ok({ ...text(`Failed: ${message(err)}`), isError: true })
        }
      }
      case 'ping':
        return ok({})
    }
    if (id === undefined) return null

    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }

  async function endSession(): Promise<void> {
    stopRetry?.()
    for (const stop of stops.splice(0)) stop()
    const r = await ready
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>(resolve => (timer = setTimeout(resolve, END_WAIT_MS)))
    await Promise.race([work.settled(), waited])
    clearTimeout(timer)
    if (!r) return
    if (r.mode === 'desktop') {
      for (const id of prepared) {
        const store = r.sessions.storeOf(id)
        const saved = await store.read().catch(() => null)
        if (saved?.presence.isTurnRunning !== true) continue
        await store
          .update(s =>
            s.presence.isTurnRunning
              ? applyTurnEvent(s, { kind: 'turn-cut-off', session: id }, { now: now(), isOpen: false, reply: '' }).state
              : s,
          )
          .catch(() => undefined)
      }
      return
    }
    const id = await currentRoot(r)
    if (id === null) return
    const left = { kind: 'left' as const, session: id, next: '' }
    await r.sessions.ended(id, s => applyTurnEvent(s, left, { now: now(), isOpen: false, reply: '' }).state)
    await deps.herdrTerminal?.end(id)
    await deps.removeSummary?.(id)
  }

  return Object.assign(handle, {
    ready: ready.then(r => r !== null),
    end: () => (ending ??= endSession()),
  })
}
