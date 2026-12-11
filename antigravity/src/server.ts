import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import type { StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { addsTabPr } from '../../core/runtime/host-prs'
import { withPreviewPages } from '../../core/runtime/preview-pages'
import type { PreviewPages } from '../../core/runtime/preview-pages'
import { recorded } from '../../core/runtime/session-presses'
import { reconcileUpdateStatus } from '../../core/runtime/session-host'
import { agentTools, isAgentTool } from '../../core/runtime/tools'
import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import type { LocalApply } from '../../node-host/local-presses'
import { makeBackground } from '../../node-host/background'
import { agySessions } from './server-host'
import type { AgySessions, HostDeps } from './server-host'
import { followTerminal } from './server-terminal'
import type { EventStream, TerminalReading } from './server-terminal'
import { applyTurnEvent, withClock, withTerminalStatus } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import type { TerminalStatus } from './terminal-status'
import { readHcGet } from './terminal-status'
import { ANTIGRAVITY } from './texts'

/** The `_meta` key of a tool call that names the root conversation, which is the session. */
const ROOT_META = 'antigravity.google/root_conversation_id'
/** How often the server ends overdue turns and shows a settled sign-in stop. */
const CLOCK_MS = 1_000
const HC_GET_TIMEOUT_MS = 5_000

/** The tools agy lists, each marked always loaded, so the model is given them by name with their descriptions. */
const TOOLS = agentTools(ANTIGRAVITY).map(tool => ({ ...tool, _meta: { 'antigravity/alwaysLoad': true } }))

/** Whether this agy process runs the host, and when it does, its Herdr terminal and its tracker's name. */
export type ServerActivation = { isHost: true; terminal: string; process: string } | { isHost: false; why: string }

export type ServerDeps = HostDeps & {
  version: string
  /** The agy process, the server's parent. */
  agyPid: number
  activation: () => Promise<ServerActivation>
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
  herdrTerminal?: HerdrTerminal
  removeSummary?: (sessionId: string) => Promise<void>
  /** Deletes the inbox model's conversations an ended process left. */
  sweep?: () => Promise<void>
  log: (text: string) => void
}

type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown> }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const text = (t: string) => ({ content: [{ type: 'text', text: t }] })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The session a call belongs to: the root conversation its `_meta` names, or null when it names none. */
export function sessionOf(params: unknown): string | null {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {}
  const id = meta[ROOT_META]

  return typeof id === 'string' && id !== '' ? id : null
}

/** The host once activation said this process runs it: its sessions, terminal, `hc` and tracker file. */
type Running = { sessions: AgySessions; terminal: string; hc: string | null; trackerPath: string }

/**
 * Answers one JSON-RPC message. `ready` resolves once activation decided, and the followers started when this process
 * runs the host. `end` is what the server does when agy closes its stdin. `settled` resolves once the work the
 * server started without waiting has ended.
 */
type Server = ((m: Message) => Promise<Record<string, unknown> | null>) & {
  ready: Promise<boolean>
  end(): Promise<void>
  settled(): Promise<void>
}

export function makeServer(given: ServerDeps): Server {
  const { onWrite } = given
  const deps = { ...given, onWrite: onWrite && (async (s: AgyState) => void onWrite(s).catch(() => undefined)) }
  const { dir, now } = deps
  const work = makeBackground()
  const stops: (() => void)[] = []
  const prepared = new Set<string>()
  let ending: Promise<void> | null = null

  const hcGet = async (hc: string, terminal: string) =>
    deps.run([hc, 'get', terminal, '--json'], { cwd: '/', timeoutMs: HC_GET_TIMEOUT_MS }).catch(() => null)

  /** The first `hc` that starts, with what its `hc get` read, or null for the reading when it failed. */
  async function readTerminal(terminal: string): Promise<{ hc: string | null; reading: TerminalReading | null }> {
    for (const hc of deps.hcs) {
      const r = await hcGet(hc, terminal)
      if (r === null || r.code === UNSTARTABLE_CODE) continue
      return { hc, reading: r.code === 0 ? readHcGet(r.stdout) : null }
    }

    return { hc: null, reading: null }
  }

  async function currentRoot(r: Running): Promise<string | null> {
    const saved: unknown = await readFile(r.trackerPath, 'utf8')
      .then(t => JSON.parse(t))
      .catch(() => null)
    const root = isRecord(saved) ? saved.root : null

    return typeof root === 'string' && root !== '' ? root : null
  }

  /** Runs once for each session this process sees: clears an update its ended process left, and prunes old sessions. */
  function prepare(r: Running, id: string): void {
    if (prepared.has(id)) return
    prepared.add(id)
    work.track(reconcileUpdateStatus(r.sessions.storeOf(id)))
    work.track(agyStore.pruneSessions(dir, id))
  }

  async function applyStatus(r: Running, status: TerminalStatus, foregroundPid: number | null): Promise<void> {
    if (status.reading.state === 'unreadable')
      deps.log(`agy ${deps.version}: terminal status not read: ${JSON.stringify(status.reading.raw)}`)
    const id = await currentRoot(r)
    if (id === null) return
    prepare(r, id)
    const at = { now: now(), agyPid: deps.agyPid, foregroundPid }
    await r.sessions.changed(id, s => (s.endedAt === null ? withTerminalStatus(s, status, at) : s))
  }

  async function onStatus(r: Running, status: TerminalStatus): Promise<void> {
    const got = r.hc === null ? null : await hcGet(r.hc, r.terminal)
    const foregroundPid = got?.code === 0 ? readHcGet(got.stdout).foregroundPid : null
    await applyStatus(r, status, foregroundPid)
  }

  let isTicking = false
  async function tick(r: Running): Promise<void> {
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

  function follow(r: Running): void {
    const { sessions } = r
    const started = [
      deps.followHerdrPresses?.(sessions.onHerdrFile),
      deps.followLocalPresses?.(sessions.onLocalPress),
      deps.followSaves?.(id => work.track(sessions.heard(id))),
      deps.every(CLOCK_MS, () => work.track(tick(r))),
    ]
    const { spawn } = deps
    if (spawn) {
      const hcs = r.hc === null ? deps.hcs : [r.hc, ...deps.hcs.filter(hc => hc !== r.hc)]
      const startedWith = async (hc: string) => {
        r.hc = hc
        const got = await readTerminal(r.terminal)
        if (got.reading) await applyStatus(r, got.reading.status, got.reading.foregroundPid)
      }
      const terminal = { spawn, hcs, terminal: r.terminal, after: deps.after, log: deps.log }
      started.push(followTerminal({ ...terminal, started: startedWith, status: s => onStatus(r, s) }))
    }
    for (const stop of started) if (stop) stops.push(stop)
    stops.push(sessions.stopDeliveries)
  }

  const ready: Promise<Running | null> = (async () => {
    const activation = await deps.activation().catch((err: unknown) => ({ isHost: false as const, why: message(err) }))
    if (!activation.isHost) return null
    const { terminal } = activation
    const { hc } = await readTerminal(terminal)
    const sessions = agySessions(deps, { terminal, hc }, work)
    const trackerPath = join(dir, 'processes', `${activation.process}.json`)
    const r: Running = { sessions, terminal, hc, trackerPath }
    if (deps.sweep) work.track(deps.sweep())
    follow(r)

    return r
  })()

  async function callTool(r: Running, name: string, args: Record<string, unknown>, params: unknown) {
    if (!isAgentTool(name)) return { ...text(`Unknown tool: ${name}`), isError: true }
    const id = sessionOf(params) ?? (await currentRoot(r))
    if (id === null) return { ...text('Not done: this call names no conversation.'), isError: true }
    prepare(r, id)
    const delegate = (await deps.delegate?.().catch(() => null)) ?? null
    const earlier = name === 'record' ? await agyStore.recordMatchesNow(args, now()) : []
    const place = deps.previewPages?.placeOf(id) ?? null
    let result = ''
    let isPrAdded = false
    const saved = await r.sessions.storeOf(id).update(s => {
      const answer = recorded(ANTIGRAVITY, s, name, args, now(), TOOL_FIELDS, delegate, earlier)
      result = answer.result
      isPrAdded = addsTabPr(s, answer.state)
      return withPreviewPages(answer.state, place)
    })
    if (place) await deps.previewPages?.write(place, saved.ledger)
    if (isPrAdded) {
      r.sessions.prsAsked(id, saved)
      r.sessions.fetchPrsNow(id)
    }

    return text(result)
  }

  const handle = async (m: Message) => {
    const { id, method, params } = m
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'inbox', version: deps.version },
        })
      case 'tools/list':
        return ok({ tools: (await ready) ? TOOLS : [] })
      case 'tools/call': {
        const r = await ready
        if (!r) return ok({ ...text('The inbox does not run in this agy process.'), isError: true })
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

  /** Ends the session agy ran, as agy exits: its turn and children cut off, its delivery failed, its claim and summary gone. */
  async function endSession(): Promise<void> {
    for (const stop of stops.splice(0)) stop()
    const r = await ready
    if (!r) return
    const id = await currentRoot(r)
    if (id === null) return
    const left = { kind: 'left' as const, session: id, next: '' }
    const ended = (s: AgyState) => applyTurnEvent(s, left, { now: now(), isOpen: false, reply: '' }).state
    await r.sessions.storeOf(id).update(s => (s.endedAt === null ? ended(s) : s))
    await deps.herdrTerminal?.end(id)
    await deps.removeSummary?.(id)
  }

  return Object.assign(handle, {
    ready: ready.then(r => r !== null),
    end: () => (ending ??= endSession()),
    settled: work.settled,
  })
}
