import { join } from 'node:path'

import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import type { ApplyPress } from '../../core/remote/herdr-app'
import { isAgentTool } from '../../core/runtime/tools'
import { MCP_TAB_ICONS, TAB_ADDRESS, TAB_MIME } from '../../core/view/mcp-tab'
import { addsTabPr } from '../../core/runtime/host-prs'
import { toolCallText } from '../../core/runtime/tool-answer'
import { withPreviewPages } from '../../core/runtime/preview-pages'
import type { PreviewPages } from '../../core/runtime/preview-pages'
import { recorded } from '../../core/runtime/session-presses'
import { SUBAGENT_REFUSED } from '../../core/runtime/set-milestones-tool'
import { reconcileUpdateStatus } from '../../core/runtime/session-host'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import type { LocalApply } from '../../node-host/local-presses'
import { stamped } from '../../node-host/mcp-tab'
import { makeBackground } from '../../node-host/background'
import type { Activation } from './activation'
import { agySessions } from './server-host'
import type { HostDeps } from './server-host'
import { hookSession, serverFollowers } from './server-follow'
import type { Running } from './server-follow'
import { leftEvent, resumedSession } from './server-resumed'
import type { EventStream } from './server-terminal'
import {
  agentSessionOf,
  callDesktopTool,
  conversationOf,
  HERDR_TOOLS,
  isModelMeta,
  paneSessionOf,
} from './server-tools'
import { sidePane } from './side-pane'
import type { ServerAbout } from './desktop-view'
import { openWork } from './open-work'
import { applyTurnEvent } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import { ANTIGRAVITY, ANTIGRAVITY_DESKTOP, OPEN_TOOL } from './texts'
import { NO_RECORD_FILES } from '../../core/domain/record-files'
import { nodeRecordFiles } from '../../node-host/record-files'

/** What `OPEN_TOOL` answers. Antigravity.app opens the pane as the first arrives. */
const OPENED = 'Inbox is open in the side pane.'
const NOT_OPENED = 'Inbox did not open.'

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
  followHerdrPresses?: (apply: ApplyPress) => (() => void) | null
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
  /** When this process started. */
  startedAt: number
  /** What each view says about this server. */
  about?: () => ServerAbout
  /** What the server with an earlier build knew, when this one takes over from it. */
  handover?: Handover | null
}

/** What a server passes to the one that takes over. The two can be of different builds. */
export type Handover = {
  /** What decided whether this process runs the host, null while nothing did. */
  activation: Activation | null
  /** The sessions the process served, whose running turns end with it. */
  prepared: readonly string[]
}

type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown> }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const text = (t: string) => ({ content: [{ type: 'text', text: t }] })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Answers one JSON-RPC message. `ready` resolves once activation decided, and the followers started when this process
 * runs the host. `end` is what the server does when agy closes its stdin.
 * `stop` ends what it follows and leaves its sessions as they are, for a newer build that takes over once `isIdle`.
 */
type Server = ((m: Message) => Promise<Record<string, unknown> | null>) & {
  ready: Promise<boolean>
  end(): Promise<void>
  isIdle(): boolean
  handover(): Handover
  stop(): void
}

export function makeServer(given: ServerDeps): Server {
  const work = makeBackground()
  const { onWrite } = given
  const deps = { ...given, onWrite: onWrite && (async (s: AgyState) => work.track(onWrite(s))) }
  const { dir, now } = deps
  const open = openWork(deps.after)
  const sessionDeps = { ...deps, after: open.after, during: open.during }
  const stops: (() => void)[] = []
  const prepared = new Set<string>(deps.handover?.prepared)
  let decided: Activation | null = null
  let ending: Promise<void> | null = null
  let isStopped = false
  let host: Running | null = null

  function prepare(r: Running, id: string): void {
    if (isStopped || prepared.has(id)) return
    prepared.add(id)
    work.track(reconcileUpdateStatus(r.sessions.storeOf(id, 'existing')))
    if (r.mode === 'desktop') work.track(r.sessions.reconcileDesktopTurn(id))
    work.track(agyStore.pruneSessions(dir, id))
  }

  const followers = serverFollowers(deps, work, open, prepare)
  const { findHc } = followers

  const pane = sidePane({ notify: deps.notify, after: open.after })
  const currentPage = async () => (await deps.devPage?.()) ?? deps.tabHtml ?? ''

  /** One activation check: the running host, null when this process does not run it, or why it could not decide. */
  async function activate(): Promise<Running | null | { undecided: string }> {
    const checkedNow = await deps
      .activation()
      .catch((err: unknown): Activation => ({ isHost: false, why: message(err), isUndecided: true }))
    const activation = 'isUndecided' in checkedNow ? (deps.handover?.activation ?? checkedNow) : checkedNow
    if (!('isUndecided' in activation)) decided = activation
    if (!activation.isHost) return 'isUndecided' in activation ? { undecided: activation.why } : null
    if (activation.mode === 'desktop') {
      const r: Running = {
        mode: 'desktop',
        sessions: agySessions(sessionDeps, { mode: 'desktop' }, work, {
          currentPage,
          process: activation.process,
          startedAt: deps.startedAt,
          about: deps.about ?? (() => ({})),
        }),
      }
      if (!isStopped) {
        if (deps.sweep) work.track(deps.sweep())
        stops.push(...followers.follow(r))
      }
      host = r
      return r
    }
    const { terminal } = activation
    const hc = await findHc(terminal)
    const target = { mode: 'herdr' as const, terminal, hc: () => r.hc }
    const trackerPath = join(dir, 'processes', `${activation.process}.json`)
    const sessions = agySessions(sessionDeps, target, work)
    const isServed = (id: string) => prepared.has(id)
    const resumed = resumedSession(deps, sessions, trackerPath, () => hookSession(trackerPath), isServed)
    const r: Extract<Running, { mode: 'herdr' }> = { mode: 'herdr', sessions, terminal, hc, resumed }
    if (!isStopped) {
      if (deps.sweep) work.track(deps.sweep())
      if (deps.startInHerdr) work.track(deps.startInHerdr())
      stops.push(...followers.follow(r))
    }
    host = r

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
        if (r !== null && !isStopped) {
          const isDesktopLate = r.mode === 'desktop' && wasUndecided
          if (isDesktopLate || deps.handover)
            deps.notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
          if (isDesktopLate) deps.notify?.({ jsonrpc: '2.0', method: 'notifications/resources/list_changed' })
        }
        return r
      }
      wasUndecided = true
      if (isStopped) return null
      if (waitMs === ACTIVATION_RETRY_MS)
        deps.log(`agy ${deps.version}: activation undecided, retrying: ${r.undecided}`)
      await new Promise<void>(resolve => {
        const cancel = deps.after(waitMs, resolve)
        stopRetry = () => (cancel(), resolve())
      })
      stopRetry = null
      if (isStopped) return null
      checked = activate()
    }
  })()

  /**
   * Opens the side pane as the agent records a question or task, also one the inbox model had already added, until the
   * pane has shown once. The app opens none for a conversation that is not on screen.
   */
  async function paneAtAnswer(root: string, conversation: string, isUnseenAsk: boolean): Promise<void> {
    if (isUnseenAsk && conversation === root) await pane.openAtQuestion(root)
    else await pane.stayAtAnswer(conversation, 'record')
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
      if (name === 'inbox_view' && !isModelMeta(params)) pane.shown(paneSessionOf(params) ?? '')
      const reply = await callDesktopTool(name, args, params, {
        currentPage,
        prepare: id => prepare(r, id),
        sessions: r.sessions,
      })
      if (reply !== null) return reply
    }
    if (!isAgentTool(name)) return { ...text(`Unknown tool: ${name}`), isError: true }
    const id = agentSessionOf(params, r.mode) ?? (r.mode === 'herdr' ? await r.resumed.current() : null)
    if (id === null) return { ...text('Not done: this call names no conversation.'), isError: true }
    const conversation = conversationOf(params)
    if (name === 'set_milestones' && conversation !== null && conversation !== id) return text(SUBAGENT_REFUSED)
    prepare(r, id)
    const place = deps.previewPages?.placeOf(id) ?? null
    const host = r.mode === 'desktop' ? ANTIGRAVITY_DESKTOP : ANTIGRAVITY
    let isUnseenAsk = false
    const answer = await toolCallText(name, async () => {
      const [delegate, earlier, below, files] = await Promise.all([
        name === 'record' ? (deps.delegate?.(id).catch(() => null) ?? null) : null,
        name === 'record' ? agyStore.recordMatchesNow(args, now()) : [],
        name === 'record' ? (deps.asksBelow?.(args) ?? []) : [],
        name === 'record' ? nodeRecordFiles(args, deps.previewPages, id) : NO_RECORD_FILES,
      ])
      let result = ''
      let isPrAdded = false
      let isAskRecorded = false
      const saved = await r.sessions.storeOf(id).update(s => {
        const changed = recorded(host, s, name, args, now(), TOOL_FIELDS, delegate, earlier, below, files)
        result = changed.result
        isPrAdded = addsTabPr(s, changed.state)
        isAskRecorded = changed.state.ledger.items.some(item => {
          const known = s.ledger.items.find(i => i.id === item.id)
          return known === undefined || known.reportedAt !== item.reportedAt
        })
        return withPreviewPages(changed.state, place)
      })
      if (place) await deps.previewPages?.write(place, saved)
      if (isPrAdded) {
        r.sessions.prsAsked(id, saved)
        r.sessions.fetchPrsNow(id)
      }
      isUnseenAsk = isAskRecorded && saved.tabSeenAt === 0
      return result
    })
    if (r.mode === 'desktop' && name === 'record') await paneAtAnswer(id, conversationOf(params) ?? '', isUnseenAsk)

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

  function stop(): void {
    if (isStopped) return
    isStopped = true
    stopRetry?.()
    followers.stop()
    pane.stop()
    for (const stop of stops.splice(0)) stop()
  }

  async function endSession(): Promise<void> {
    stop()
    const r = await ready
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>(resolve => (timer = setTimeout(resolve, END_WAIT_MS)))
    await Promise.race([work.settled(), waited])
    clearTimeout(timer)
    if (!r) return
    if (r.mode === 'desktop') {
      for (const id of prepared) await r.sessions.endDesktopTurn(id).catch(error => deps.log(message(error)))
      return
    }
    const id = await r.resumed.current()
    if (id === null) return
    await r.sessions.ended(id, s => applyTurnEvent(s, leftEvent(id), { now: now(), isOpen: false, reply: '' }).state)
    await deps.herdrTerminal?.end(id)
    await deps.removeSummary?.(id)
  }

  const receive = (m: Message) => {
    if (isStopped) return Promise.resolve(null)
    const reply = open.during(() => handle(m))
    work.track(reply)
    return reply
  }
  return Object.assign(receive, {
    ready: ready.then(r => r !== null),
    end: () => (ending ??= endSession()),
    isIdle: () => open.isIdle() && work.isIdle() && host?.sessions.isAwaitingArrival() !== true,
    handover: () => ({ activation: decided, prepared: [...prepared] }),
    stop,
  })
}
