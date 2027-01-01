import { makeCompanion } from './server-companion'
import type { CompanionHandler } from '../../core/remote/companion-protocol'
import type { UpdateMode } from '../../node-host/detached-update'
import type { RunWithInput } from '../../node-host/run'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import type { AskBelow } from '../../core/domain/ask-match'
import type { RunningSession } from '../../core/domain/named-asks'
import { withPointsTold } from '../../core/domain/point-sends'
import { noteText } from '../../core/view/press-reducer'
import { preconditionsOf } from '../../core/domain/preconditions'
import { withSentFields } from '../../core/domain/tool-schemas'
import { recorded, withHolds } from '../../core/runtime/session-presses'
import { isMcpPress, MCP_TAB_ICONS, RESULT_PICTURE_TOOL } from '../../core/view/mcp-tab'
import type { McpPressReply } from '../../core/view/mcp-tab'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { StartedFile } from '../../core/remote/herdr-app'
import type { LocalApply } from '../../node-host/local-presses'
import { withCollapse } from '../../core/view/collapse'
import { typedPressOf } from '../../core/view/typed-words'
import { isTabInView, lookOnView, noteToolCall, viewOf } from './core'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { saveTyped, sessionStore } from './state'
import type { OnWrite } from './host'
import { makeCatchUpOnOpen } from './server-catch-up'
import { makeDemo } from './server-demo'
import { makeSessionHost } from './server-host'
import { linkedPrReads } from '../../core/runtime/linked-pr-reads'
import {
  holdsOf,
  isSubagentCall,
  listedToolFields,
  noteToolsListed,
  sessionOf,
  shownRowsOf,
  shownTabOf,
  stamped,
  TAB_ADDRESS,
  TAB_MIME,
  TOOLS,
  turnOf,
} from './server-tools'
import { makeHooksTrustNow } from './server-trust'
import { makeTabViews, NO_VIEW_HOST } from './tab-views'
import type { ViewHost } from './tab-views'
import { makeBackground } from '../../node-host/background'
import { pruneSessions, readState, recordMatchesNow, updateState } from './state'
import { readViewers } from '../../node-host/viewer-files'
import { isPrsTabViewed } from '../../core/runtime/remote-viewers'
import { addsTabPr } from '../../core/runtime/host-prs'
import { SUBAGENT_REFUSED } from '../../core/runtime/set-milestones-tool'
import { toolCallText } from '../../core/runtime/tool-answer'
import type { SessionState } from './state'
import { CODEX, inboxToolText } from './texts'
import type { CodexHerdrAsk } from './server-herdr'
import { withPreviewPages } from '../../core/runtime/preview-pages'
import type { PreviewPages } from '../../core/runtime/preview-pages'
import { resultPicture } from '../../node-host/result-picture'
import { nodeToolFiles } from '../../node-host/tool-files'

export type ServerDeps = {
  dir: string
  now: () => number
  exec: RunWithInput
  tabHtml: string
  /** The codex binary to run `queue` with when no hook has named one yet. */
  fallbackCli: () => Promise<string>
  devPage?: () => Promise<string | null>
  /**
   * What Codex lists for the inbox's hooks in a folder, the chat's or else the home folder, or null when it cannot say.
   * Without it, the tab does not say when Codex is not running the inbox's hooks.
   */
  hooksTrust?: (cli: string, folder: string) => Promise<HooksTrust | 'trusted' | null>
  /** Reads whether another app covers the desktop app the server runs under. Without it, a hidden tab is out of view. */
  viewHost?: ViewHost
  /** Whether `codex queue` on a binary takes `--resume`. Without it, a press never passes `--resume`. */
  queueResumes?: (cli: string) => Promise<boolean>
  build?: string
  loadError?: () => string | null
  isPluginFolderGone?: () => boolean
  isNextBuild?: boolean
  /** The page template for a comparison, beside the handler's bundle. */
  comparePage: string
  /** Where each session's previews pages go, and the write that fills them. Without it, no page is written. */
  previewPages?: PreviewPages
  /**
   * Where a chat the inbox has not seen is caught up from when its tab opens. Without it, the chat catches up at its
   * first hook.
   */
  openCatchUp?: {
    codexHome: string
    startUpdate: (sessionId: string, mode?: UpdateMode) => void
  }
  /** Reports each state the server writes to the Herdr app terminal Codex runs in. */
  onWrite?: OnWrite
  /** Starts applying the presses the Herdr look writes, with `apply`. */
  followHerdrPresses?: (apply: (sessionId: string, file: HerdrFile) => Promise<StartedFile>) => void
  /** Starts applying the presses scoped inboxes write, with `apply`. */
  followLocalPresses?: (apply: LocalApply) => void
  /**
   * Starts calling `heard` with each session whose saved state changed, as when a hook saved it. The server then reads
   * the PRs when the save shows a PR on the tab that no read has tried, and follows a turn that runs until it ends.
   */
  followSaves?: (heard: (sessionId: string) => void) => void
  /**
   * Starts calling `look` on a timer with each chat whose summary says that a turn runs in this Codex. The server then
   * reads the chat's log, and ends a turn the person stopped, which runs no hook.
   */
  followRunning?: (look: (sessionId: string) => void) => void
  /** Starts calling `fn` each `AWAY_CHECK_MS`. Without it, only a save or a view checks whether to tell the person what changed. */
  followClock?: (fn: () => void) => void
  /** The question before the tab installs the inbox's Herdr mod. Without it, the tab never asks. */
  herdrAsk?: CodexHerdrAsk
  delegate?: (sessionId: string) => Promise<DelegateSession | null>
  /** The open asks of the sessions under this one, as `core/remote/asks-below.ts:asksBelowReader` reads them for a `record` call. Without it, none. */
  asksBelow?: (input: Record<string, unknown>) => Promise<readonly AskBelow[]>
  /** The sessions that run here, as `core/remote/running-sessions.ts` reads them. Without it, no ask closes by them. */
  runningSessions?: () => Promise<readonly RunningSession[]>
  /**
   * The Codex session that runs in the Herdr app terminal the server runs in, from the terminal's claim. The server asks
   * whether Codex runs the inbox's hooks for it as it starts, since a plugin update both stops the hooks and starts a new
   * server. Without it, none.
   */
  herdrSession?: () => Promise<string | null>
}

type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown> }

const text = (t: string) => ({ content: [{ type: 'text', text: t }] })

export type PressReply = McpPressReply<SessionState>

/**
 * Answers one message. `settled` resolves once the PR fetches, their state updates, the prune, the delegate check, the
 * reads of heard saves and the asks about the hooks' trust, with their saves, it started have ended.
 */
export type Server = ((m: Message) => Promise<Record<string, unknown> | null>) & {
  settled(): Promise<void>
  companion: CompanionHandler
}

export function makeServer(given: ServerDeps): Server {
  const { onWrite } = given
  // Each report reads the newest state itself, so a tool call or press answers without waiting on `hc label`.
  const deps = { ...given, onWrite: onWrite && (async (s: SessionState) => void onWrite(s).catch(() => undefined)) }
  const { dir, now } = deps
  const prunedFor = new Set<string>()
  /** Each chat's newest turn in its rollout, as its last view read it. */
  const newestTurns = new Map<string, string>()
  const tabViews = makeTabViews(now, deps.viewHost ?? NO_VIEW_HOST, async id => {
    const s = await readState(dir, id)

    return { tabInViewAt: isTabInView(s, now()) ? s.tabInViewAt : 0, tabCoveredApp: s.tabCoveredApp }
  })
  const background = makeBackground()
  const hooksTrustNow = makeHooksTrustNow(deps, newestTurns, background.track)
  const herdrSession = deps.herdrSession?.()
  if (herdrSession)
    background.track(herdrSession.then(async id => void (id && hooksTrustNow(await readState(dir, id), id))))
  const catchUpOnOpen = makeCatchUpOnOpen(deps)

  const currentPage = async () => (await deps.devPage?.()) ?? deps.tabHtml
  const {
    wakeAfterSettle,
    fetchPrsNow,
    fetchPrsWhenDue,
    checkDelegatesWhenDue,
    checkAway,
    watchTurnWhenDue,
    lookAtTurn,
    watchAway,
    served,
    onPress,
    onHerdrFile,
    onLocalPress,
  } = makeSessionHost(deps, newestTurns, hooksTrustNow, currentPage, background)
  const { demoOf, onDemoPress, collapseDemo } = makeDemo(deps, served)
  const linkedPrs = linkedPrReads(id => readState(dir, id), fetchPrsNow)
  deps.followHerdrPresses?.(onHerdrFile)
  deps.followLocalPresses?.(onLocalPress)
  deps.followSaves?.(id => {
    background.track(linkedPrs.heard(id))
    background.track(watchTurnWhenDue(id))
    checkAway(id)
  })
  deps.followRunning?.(id => background.track(lookAtTurn(id)))

  async function callTool(
    name: string,
    args: Record<string, unknown>,
    id: string | null,
    turn: string | null | undefined,
  ) {
    if (!id) return { ...text('Not done: this call carries no session id.'), isError: true }
    const heard = (s: SessionState) => (turn === undefined ? s : noteToolCall(s, turn, now()))
    switch (name) {
      case 'record':
      case 'close':
      case 'order_prs':
      case 'set_milestones': {
        const answer = await toolCallText(name, async () => {
          let result = ''
          let added = null as SessionState | null
          const [delegate, earlier, below, files] = await Promise.all([
            name === 'record' ? (deps.delegate?.(id).catch(() => null) ?? null) : null,
            name === 'record' ? recordMatchesNow(args, now()) : [],
            name === 'record' ? (deps.asksBelow?.(args) ?? []) : [],
            nodeToolFiles(name, args, deps.previewPages, id),
          ])
          const place = deps.previewPages?.placeOf(id) ?? null
          const saved = await sessionStore(dir, id, now, deps.onWrite).update(s => {
            const fields = withSentFields(listedToolFields(), name, args)
            const r = recorded(CODEX, s, name, args, now(), fields, delegate, earlier, below, files)
            result = r.result
            if (addsTabPr(s, r.state)) added = r.state
            return withPreviewPages(heard(r.state), place)
          })
          if (place) await deps.previewPages?.write(place, saved)
          if (added) {
            linkedPrs.asked(id, added)
            fetchPrsNow(id)
          }
          return result
        })
        return text(answer)
      }
      case 'inbox': {
        const s = turn === undefined ? await readState(dir, id) : await updateState(dir, id, heard, now)
        return text(inboxToolText(viewOf({ ...s, ledger: withPointsTold(s.ledger, s) }, now())))
      }
      case 'inbox_view': {
        const holds = holdsOf(args)
        if (args.demo === true)
          return { ...text('Inbox demo'), structuredContent: await served(demoOf(id), id, true, holds) }
        if (typeof args.isInView === 'boolean') await tabViews.heard(id, args.isInView)
        await wakeAfterSettle(id).catch(() => undefined)
        await catchUpOnOpen(id).catch(() => undefined)
        const sentTab = shownTabOf(args.tab)
        const s = await updateState(
          dir,
          id,
          s => {
            const shownTab = sentTab ?? s.shownTab

            const looked = lookOnView(s, shownTab, now(), shownRowsOf(args), holds.listInput)
            return {
              ...withHolds(looked, holds),
              tabSeenAt: now(),
              ...tabViews.lastOf(id),
              shownTab,
            }
          },
          now,
        )
        fetchPrsWhenDue(id, s)
        checkDelegatesWhenDue(id, s)
        checkAway(id)
        return { ...text('Inbox view'), structuredContent: await served(s, id, false, holds) }
      }
      case 'inbox_tab_page':
        return { ...text('Tab page'), structuredContent: { html: stamped(await currentPage()) } }
      case RESULT_PICTURE_TOOL.name:
        return {
          ...text('Picture'),
          structuredContent: await resultPicture((await readState(dir, id)).ledger.overview),
        }
      case 'inbox_press': {
        const asked = args.press as {
          action?: unknown
          isYes?: unknown
          id?: unknown
          isCollapsed?: unknown
          draftGeneration?: unknown
        }
        if (asked.action === 'herdr-ask' && deps.herdrAsk) {
          const r = await deps.herdrAsk.answer(asked.isYes === true)
          return { ...text(r.failure ?? 'Done'), structuredContent: r }
        }
        const typedRows = typedPressOf(asked)
        const thread = args.thread
        const generation = asked.draftGeneration ?? 0
        const canSave = args.demo !== true && typeof thread === 'string' && typeof generation === 'number'
        if (typedRows && canSave) {
          const isSaved = await saveTyped(dir, thread, typedRows, now, generation)
          return { ...text('Done'), structuredContent: { isSaved } }
        }
        if (asked.action === 'collapse' && typeof asked.id === 'string' && asked.id !== '') {
          const [row, isCollapsed, holds] = [asked.id, asked.isCollapsed === true, holdsOf(args)]
          if (args.demo !== true && args.thread !== undefined && args.thread !== id) {
            const view = await served(await readState(dir, id), id, false, holds)
            return { ...text(noteText()), structuredContent: { view, copy: null, error: null, note: 'stale' } }
          }
          const view =
            args.demo === true
              ? await collapseDemo(id, row, isCollapsed, holds)
              : await served(
                  await sessionStore(dir, id, now, deps.onWrite).update(s => withCollapse(s, row, isCollapsed, now())),
                  id,
                  false,
                  holds,
                )
          return { ...text('Done'), structuredContent: { view, copy: null, error: null, note: null } }
        }
        if (!isMcpPress(asked)) return { ...text('Not done: invalid press.'), isError: true }
        const p = asked
        const holds = holdsOf(args)
        const when = preconditionsOf(args.when)
        if (when === null) return { ...text('when is not a list of known checks'), isError: true }
        const pressedAt = typeof args.pressedAt === 'number' ? args.pressedAt : undefined
        const r = await (args.demo === true
          ? onDemoPress(id, p, args.thread, holds, pressedAt)
          : onPress(id, p, args.thread, holds, when, pressedAt))
        return { ...text(r.error ?? (r.note ? noteText() : 'Done')), structuredContent: r }
      }
    }

    return { ...text(`Unknown tool: ${name}`), isError: true }
  }

  const handle = async (m: Message) => {
    const { id, method, params } = m
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: (params?.protocolVersion as string) ?? '2025-06-18',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'inbox', version: VERSION, icons: MCP_TAB_ICONS },
        })
      case 'tools/list':
        noteToolsListed()
        return ok({ tools: TOOLS })
      case 'tools/call': {
        const name = String(params?.name ?? '')
        const args = (params?.arguments ?? {}) as Record<string, unknown>
        const session = sessionOf(params)
        if (session) watchAway(session)
        const meta = params?._meta
        const fromModel = typeof meta === 'object' && meta !== null && 'x-codex-turn-metadata' in meta
        const isPaneTool = name === 'inbox_view' || name === 'inbox_press' || name === RESULT_PICTURE_TOOL.name
        if (fromModel && isPaneTool) return ok({ ...text('Only the Inbox tab can use this tool.'), isError: true })
        if (name === 'set_milestones' && isSubagentCall(params)) return ok(text(SUBAGENT_REFUSED))
        try {
          const result = ok(await callTool(name, args, session, turnOf(params)))
          if (session && !prunedFor.has(session)) {
            prunedFor.add(session)
            background.track(pruneSessions(dir, session))
          }
          return result
        } catch (err) {
          return ok({ ...text(`Failed: ${err instanceof Error ? err.message : String(err)}`), isError: true })
        }
      }
      case 'resources/list':
        return ok({ resources: [{ uri: TAB_ADDRESS, name: 'Inbox', mimeType: TAB_MIME }] })
      case 'resources/templates/list':
        return ok({ resourceTemplates: [] })
      case 'resources/read': {
        // Codex drops the frame when the reply names another address than the one it asked for, and a tab opened
        // under an older build asks by that build's address.
        const asked = String(params?.uri ?? '')

        return ok({
          contents: [
            {
              uri: asked.startsWith('ui://inbox/') ? asked : TAB_ADDRESS,
              mimeType: TAB_MIME,
              text: stamped(deps.tabHtml),
            },
          ],
        })
      }
      case 'ping':
        return ok({})
    }
    if (id === undefined) return null

    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }

  const companion = makeCompanion(deps, {
    opened: async id => {
      const errors: string[] = []
      for (const recover of [wakeAfterSettle, catchUpOnOpen]) {
        try {
          await recover(id)
        } catch (error) {
          errors.push(error instanceof Error ? error.message : 'Inbox recovery could not finish.')
        }
      }
      return errors
    },
    apply: async (id, file) => void (await (await onHerdrFile(id, file)).waiting?.()),
    fetch: async (id, state) =>
      fetchPrsWhenDue(id, state, isPrsTabViewed((await readViewers(deps.dir, id)).leases, now())),
    trust: hooksTrustNow,
  })
  return Object.assign(handle, { settled: background.settled, companion })
}
