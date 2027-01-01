import { AGENT_NAMES } from '../../core/domain/client-features'
import { summaryAskCount } from '../../core/remote/summary'
import { mapFiles } from '../../core/runtime/file-batches'
import { isMaybeStale, unsentWords } from '../../core/view/band'
import { reconcileUpdateStatus } from './update'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import { SETTLE_WINDOW_MS } from './settle'
import { lstat } from 'node:fs/promises'
import { basename } from 'node:path'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { commandsOf, remoteReceipts } from '../../core/runtime/remote-command-state'
import { lockedCommandStore } from '../../node-host/session-state'
import { remoteViewerReceipts } from '../../core/runtime/remote-viewers'
import { presentedSession } from '../../core/view/session-presentation'
import { readState, statePath, isPrFetchRunning } from './state'
import { CODEX_REMOTE_ACTIONS } from './summary'
import { readViewers } from '../../node-host/viewer-files'
import type { SessionState } from './state'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { ServerDeps } from './server'
import type { HooksTrust } from '../../core/view/hooks-trust'
import type { CompanionHandler, CompanionView } from '../../core/remote/companion-protocol'

export function makeCompanion(
  deps: ServerDeps,
  operations: {
    opened(id: string): Promise<string[]>
    apply(id: string, file: HerdrFile): Promise<void>
    fetch(id: string, state: SessionState): Promise<void>
    trust(state: SessionState, id: string): HooksTrust | null
  },
): CompanionHandler {
  const known = async (id: string) => {
    const path = statePath(deps.dir, id)
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await lstat(path)
      if (!before.isFile() || before.isSymbolicLink() || before.size > 16 * 1024 * 1024)
        throw new Error('This chat has no readable saved Inbox.')
      const state = await readState(deps.dir, id)
      const after = await lstat(path)
      if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) continue
      if (state.sessionId !== id) throw new Error('The saved Inbox belongs to another chat.')
      return { state, savedAt: before.mtimeMs }
    }
    throw new Error('This Inbox changed while it was being read. Try again.')
  }
  return async (request, configured) => {
    if (request.operation === 'list') {
      const sessions = await mapFiles(configured, async entry => {
        try {
          const { state, savedAt } = await known(entry.id)
          const view = sessionView(state, deps.now(), SETTLE_WINDOW_MS)
          return {
            available: true,
            fresh: !isMaybeStale(view.sync.ledger),
            error: '',
            id: entry.id,
            name: entry.name || basename(state.root) || 'Codex chat',
            project: state.root,
            working: state.presence.isTurnRunning,
            asks: summaryAskCount(state, view, null, AGENT_NAMES.codex),
            findings: view.findings.count,
            prs: view.prs.count,
            unsent: unsentWords(view.lastActions) ?? undefined,
            writtenAt: savedAt,
          }
        } catch {
          return {
            id: entry.id,
            name: entry.name || 'Codex chat',
            available: false,
            fresh: false,
            error: 'This saved Inbox could not be read.',
            project: '',
            working: false,
            asks: 0,
            findings: 0,
            prs: 0,
            writtenAt: 0,
          }
        }
      })
      return { version: 1, sessions }
    }
    const entry = configured.find(s => s.id === request.session)
    if (!entry) throw new Error('This chat is not shared with the companion.')
    let captured = await known(entry.id)
    const opened = request.operation === 'view' && request.opened
    const warnings = opened ? await operations.opened(entry.id) : []
    if (request.operation === 'apply') await operations.apply(entry.id, request.file)
    if (opened || request.operation === 'apply') captured = await known(entry.id)
    if (opened && captured.state.presence.isUpdating) {
      await reconcileUpdateStatus(deps.dir, entry.id)
      captured = await known(entry.id)
    }
    const { state, savedAt } = captured
    const [viewers, commands] = await Promise.all([
      readViewers(deps.dir, entry.id),
      commandsOf(lockedCommandStore(deps.dir, entry.id, deps.now), state),
    ])
    if (opened) void operations.fetch(entry.id, state).catch(() => undefined)
    const trust = opened ? operations.trust(state, entry.id) : null
    const result: CompanionView = {
      sessionId: entry.id,
      name: entry.name || basename(state.root) || 'Codex chat',
      projectFolder: state.root,
      writtenAt: Math.max(savedAt, viewers.writtenAt, commands.writtenAt),
      serverNow: deps.now(),
      version: VERSION,
      isFetchingPrs: isPrFetchRunning(state),
      remoteActions: CODEX_REMOTE_ACTIONS,
      remoteHistoryAfter: commands.floor,
      receipts: remoteReceipts(commands),
      viewers: remoteViewerReceipts(viewers.leases),
      session: { ...emptySession(), ...presentedSession(state) },
      warnings: [...warnings, ...(trust ? [HOOKS_TRUST_TEXT[trust]] : [])],
    }
    return result
  }
}
