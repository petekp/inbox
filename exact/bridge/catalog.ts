import { desktopBinding, desktopDirectory, desktopEntry } from './desktop'
import { findCoordinatorRoots } from './coordinator-roots'
import { compareDirectoryEntries } from './federation'
import { federatedScopedView } from './opened-fleet'
import { visitTo } from './page-visits'
import { projectsForSession } from './project-list'
import { namedFromSession } from './sessions-read'
import { bridgeLocalProvider, entryAttention, localCatalogId } from './local-sessions'
import { isScopeId } from '../view-limits'
import { registerScopedActions } from './scoped-targets'
import { buildScopeEntries, projectScopedSnapshot } from './scoped-view'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { agentNameOfApp } from '../../core/domain/client-features'
import { sessionDisplayName } from '../../core/domain/session-tree'
import { agentClock, forgetRemoteClock } from './remote-clock'
import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { hostname } from 'node:os'
import { readFile } from 'node:fs/promises'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { runtimeRoot } from '../tools/paths'
import { publishedTerminal, remoteHost } from './remote'
import { classifySessionReadFailure, UnreadableInbox } from './read-inbox'
import { keepOnlyListed, readListedSession } from './listed-session'
import { finalizeSessionSnapshot } from './inbox-projection'
import { isSessionFile } from '../../core/view/session-files'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import type { Unreadable } from '../../core/remote/unreadable'
import type { ScopedUnavailableCause } from '../../core/view/degraded'
import { terminalNamer } from './terminal-name'
import { activeBinding, boundTerminal, knownAgent, listsAsAgent, supportedAgent, verifiedAgent } from './binding'
import type { HostBinding, SessionBinding } from './binding'
import { coreRequest, listTerminals, type Terminal } from './core'
import { currentView, emptySnapshot } from './view'
import { NO_VIEW_PREFERENCES } from './collapse-view'
import type { ViewPreferences } from './collapse-view'

import type { Result } from '../app.contract'

type Directory = Result<'loadSessions'>
type Entry = Omit<Directory['entries'][number], 'duplicate'>
type CatalogRecord = {
  binding: SessionBinding
  entry: Entry
  unreadable?: Unreadable
  unavailable?: ScopedUnavailableCause
  missing?: boolean
  hadReadable?: boolean
  createdMs?: number
  homeMismatch?: boolean
  hasInbox?: boolean
}
const entries = new Map<string, CatalogRecord>()
const metaById = new Map<string, ParentClaims>()
let latestTerminals: Terminal[] = []
const keyOf = (b: SessionBinding) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        b.machine
          ? [b.socket, b.appHome, b.terminal, b.session, b.machineId]
          : [b.socket, b.appHome, b.terminal, b.session],
      ),
    )
    .digest('hex')
let refreshing: Promise<Directory> | null = null
let discoveredOnce = false

const cachePath = resolve(runtimeRoot, 'session-catalog.json')
let loaded = false
let persisted = ''

async function restoreCatalog(selected: SessionBinding) {
  if (loaded) return
  const raw = await readFile(cachePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '[]'
    throw error
  })
  const saved: unknown = JSON.parse(raw)
  if (!Array.isArray(saved)) throw new Error('Saved sessions could not be read.')
  for (const value of saved) {
    if (!value || typeof value !== 'object') continue
    const b = value.binding,
      e = value.entry
    if (
      !b ||
      !e ||
      b.socket !== selected.socket ||
      (b.machine
        ? remoteHost(b.terminal)?.appHome !== b.appHome || remoteHost(b.terminal)?.id !== b.machineId
        : b.appHome !== (selected.localAppHome ?? selected.appHome)) ||
      typeof b.terminal !== 'string' ||
      typeof b.session !== 'string'
    )
      continue
    if (b.session !== '' && !isSessionFile(`${b.session}.json`)) continue
    if (!['name', 'project', 'host', 'agent'].every(k => typeof e[k] === 'string')) continue
    const binding = {
      source: selected.source,
      socket: selected.socket,
      appHome: b.appHome,
      session: b.session,
      terminal: b.terminal,
      ...(b.machine ? { machine: b.machine, machineId: b.machineId } : {}),
    }
    const id = keyOf(binding)
    entries.set(id, {
      binding,
      entry: {
        id,
        session: b.session,
        name: sessionDisplayName(e.name, UNNAMED_SESSION),
        project: e.project,
        location: typeof e.location === 'string' ? e.location : '',
        host: e.host,
        agent: e.agent,
        state: 'disconnected',
        reason: 'The agent host is disconnected.',
        asks: 0,
        attention: '',
        fresh: false,
        readOnly: id !== keyOf(selected),
      },
    })
  }
  loaded = true
}

async function saveCatalog() {
  const text = JSON.stringify(
    [...entries.values()].map(({ binding, entry }) => ({
      binding,
      entry: {
        name: entry.name,
        project: entry.project,
        location: entry.location,
        host: entry.host,
        agent: entry.agent,
      },
    })),
  )
  if (text === persisted) return
  await atomicWritePrivateFile(cachePath, text)
  persisted = text
}

function directoryEntries() {
  const values = [...entries.values()].map(v => v.entry)
  const counts = new Map<string, number>()
  for (const entry of values) if (entry.state !== 'ended') counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1)
  return values.map(entry => ({ ...entry, duplicate: (counts.get(entry.name) ?? 0) > 1 })).sort(compareDirectoryEntries)
}

async function discover() {
  const selected = await activeBinding()
  if (!selected) return { entries: [], defaultId: '', error: 'No agent host is configured.' }
  const defaultId = keyOf(selected)
  try {
    await restoreCatalog(selected)
  } catch {
    return { entries: directoryEntries(), defaultId, error: 'Saved session history could not be read.' }
  }
  try {
    const [terminals, machineResult] = await Promise.all([
      listTerminals(selected, true),
      coreRequest('machine.list', {}, selected),
    ])
    latestTerminals = terminals
    const isListed = (terminal: Terminal) => listsAsAgent(terminal, selected.source)
    const nameOf = terminalNamer(terminals, selected.source)
    const present = new Set<string>()
    await Promise.all(
      terminals.map(async terminal => {
        const publishedId = terminal.labels?.['inbox.session'] ?? ''
        const hasInbox = publishedId !== ''
        const validId = hasInbox && isSessionFile(`${publishedId}.json`)
        const session = validId ? publishedId : ''
        if (!isListed(terminal)) return
        const remote = remoteHost(terminal.address)
        const machine = remote && machineResult.machines.find(m => m.name === remote.name && m.id === remote.id)
        const binding = {
          source: selected.source,
          socket: selected.socket,
          appHome: selected.localAppHome ?? selected.appHome,
          terminal: terminal.address,
          session,
          ...(remote ? { appHome: remote.appHome, machine: remote.name, machineId: remote.id } : {}),
        }
        const id = keyOf(binding)
        metaById.set(id, parentClaims(terminal))
        const isLocal = /^t[0-9a-z]+$/.test(terminal.address)
        const isSupportedAgent = supportedAgent(terminal, selected.source)
        present.add(id)
        const oldRecord = entries.get(id)
        const old = oldRecord?.entry
        const labelledHome = terminal.labels?.['inbox.home']
        const homeMismatch = Boolean(labelledHome && labelledHome !== binding.appHome)
        const createdMs = terminal.created_ms ?? oldRecord?.createdMs
        let hadReadable = oldRecord?.hadReadable ?? false
        const connectedRemote = Boolean(remote && machine?.state === 'connected')
        const entry: Entry = {
          id,
          session,
          name: nameOf(terminal),
          project: old?.project ?? '',
          location: [
            terminal.labels['where'],
            terminal.created_ms ? `Terminal opened ${new Date(terminal.created_ms).toLocaleString()}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          host: isLocal ? hostname() : (terminal.address.split('/')[0] ?? terminal.address),
          agent: agentNameOfApp(terminal.status?.app) ?? terminal.status?.app ?? 'Unknown agent',
          state: 'unsupported',
          reason:
            isLocal || connectedRemote
              ? 'This agent is not supported yet.'
              : 'This remote host needs its own Inbox connection.',
          asks: 0,
          attention: '',
          fresh: false,
          readOnly: id !== defaultId,
        }
        let unreadable: Unreadable | undefined
        let unavailable: ScopedUnavailableCause | undefined =
          isLocal || connectedRemote ? 'unsupported-agent' : 'unsupported-host'
        let missing = false
        if (remote && !connectedRemote) {
          forgetRemoteClock(binding)
          entry.state = 'disconnected'
          entry.reason = 'The agent host is disconnected.'
          unavailable = undefined
        } else if ((isLocal || connectedRemote) && knownAgent(terminal)) {
          const verified = isLocal ? isSupportedAgent : verifiedAgent(terminal)
          if (!validId) {
            entry.state = 'unavailable'
            entry.reason = 'This session has not published a valid Inbox identity.'
            unavailable = 'no-identity'
          } else if (!verified) {
            entry.state = 'unavailable'
            entry.reason = 'Cannot verify that this agent is running.'
            unavailable = 'unverified-agent'
          } else {
            unavailable = undefined
            try {
              const { envelope, projectFolder, ...listed } = await readListedSession(id, binding)
              const running = isLocal ? terminal : await boundTerminal(binding)
              if (
                envelope.sessionId !== session ||
                envelope.terminal !== publishedTerminal(binding) ||
                envelope.host !== running.status?.app
              )
                throw new UnreadableInbox({ cause: 'damaged', why: 'published session does not match terminal' })
              const clock = await agentClock(binding)
              hadReadable = true
              entry.project = basename(projectFolder ?? '')
              entry.agent = envelope.agent
              entry.state =
                terminal.status?.state === 'blocked'
                  ? 'waiting'
                  : listed.isTurnRunning || terminal.status?.state === 'working'
                    ? 'working'
                    : 'active'
              entry.asks = listed.counts.asks
              entry.attention = entryAttention(listed.counts)
              entry.fresh = clock.reliable && listed.isLedgerCurrent
              entry.reason = ''
              entry.readOnly =
                process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2'
                  ? !(clock.reliable && clock.privateFiles) || envelope.remoteProtocol !== 2
                  : id !== defaultId
            } catch (error) {
              const failed = classifySessionReadFailure(error, entry.agent)
              unreadable = failed.unreadable
              missing = failed.missing ?? false
              entry.state = failed.state
              entry.reason = failed.reason
            }
          }
        }
        entries.set(id, {
          ...{ binding, entry, unreadable, unavailable, missing },
          ...{ hadReadable, createdMs, homeMismatch, hasInbox },
        })
      }),
    )
    keepOnlyListed(present)
    for (const [id, saved] of entries)
      if (!present.has(id)) {
        const offline =
          saved.binding.machine &&
          !machineResult.machines.some(
            m => m.name === saved.binding.machine && m.id === saved.binding.machineId && m.state === 'connected',
          )
        saved.unreadable = undefined
        saved.unavailable = undefined
        saved.missing = false
        saved.entry = {
          ...saved.entry,
          state: offline ? 'disconnected' : 'ended',
          reason: offline ? 'The agent host is disconnected.' : 'This session ended.',
          fresh: false,
        }
      }
    let error = ''
    try {
      await saveCatalog()
    } catch {
      error = 'Session history could not be saved. Keep the helper running.'
    }
    return {
      entries: directoryEntries(),
      defaultId,
      error,
    }
  } catch {
    for (const saved of entries.values()) {
      forgetRemoteClock(saved.binding)
      saved.entry = { ...saved.entry, state: 'disconnected', fresh: false, reason: 'The agent host is disconnected.' }
    }
    return { entries: directoryEntries(), defaultId, error: 'The agent host is disconnected.' }
  }
}

export function sessionDirectory() {
  if (!refreshing)
    refreshing = discover()
      .catch(() => ({ entries: directoryEntries(), defaultId: '', error: 'The agent host is disconnected.' }))
      .then(async directory => {
        discoveredOnce = true
        const [desktop, localEntries] = await Promise.all([
          desktopDirectory(),
          bridgeLocalProvider.directory().catch(() => []),
        ])
        const seenSessions = new Set([...directory.entries, ...desktop.entries].map(e => e.session))
        const uniqueLocal = localEntries.filter(e => !seenSessions.has(e.session))
        const combined = [...directory.entries, ...desktop.entries, ...uniqueLocal]
        const counts = new Map<string, number>()
        for (const entry of combined) counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1)
        const deduped = combined
          .map(entry => ({ ...entry, duplicate: (counts.get(entry.name) ?? 0) > 1 }))
          .sort(compareDirectoryEntries)
        const discoveryOrder = new Map([...entries.keys()].map((id, i) => [id, i]))
        const coordinatorRoots = findCoordinatorRoots(
          deduped,
          metaById,
          id => {
            const saved = entries.get(id)
            return (
              saved && {
                binding: saved.binding,
                discoveryOrder: discoveryOrder.get(id) ?? 0,
                hasInbox: saved.hasInbox,
              }
            )
          },
          id => bridgeLocalProvider.summaryByCatalogId(id),
          latestTerminals,
        )
        const scopeEntries = buildScopeEntries(deduped, coordinatorRoots)
        return {
          entries: [...scopeEntries, ...deduped],
          defaultId: directory.defaultId || desktop.entries[0]?.id || uniqueLocal[0]?.id || '',
          error: [
            directory.entries.length === 0 && (desktop.entries.length || uniqueLocal.length) ? '' : directory.error,
            desktop.error,
          ]
            .filter(Boolean)
            .join(' '),
        }
      })
      .finally(() => {
        refreshing = null
      })
  return refreshing
}

export async function selectedView(
  id: string,
  since: number,
  viewer = '',
  preferences: ViewPreferences = NO_VIEW_PREFERENCES,
  mode: 'mobile' | 'desktop' = 'desktop',
  openRow = '',
): Promise<Result<'loadInbox'>> {
  const targetId = id || (await sessionDirectory()).defaultId
  const page = { id: targetId, viewer, openRow }
  const folds = JSON.stringify([preferences.folds, preferences.collapsed, openRow])
  const visit = visitTo({ ...page, folds }, Date.now())
  const listed = async () => {
    if (!discoveredOnce) await sessionDirectory().catch(() => undefined)
    return { herdrEntries: entries, metaById, terminals: latestTerminals }
  }
  if (isScopeId(targetId))
    return federatedScopedView({
      ...(await listed()),
      scopeId: targetId,
      mode,
      folds: preferences.folds,
      viewer,
      openRow,
    })
  const others = {
    ...(await projectsForSession(page, listed)),
    readNamed: () => namedFromSession(targetId, listed),
  }
  const localSummary = targetId ? await bridgeLocalProvider.findByCatalogId(targetId) : undefined
  if (localSummary) {
    const { view, actions } = projectScopedSnapshot({
      scopeId: targetId,
      summaries: [localSummary],
      mode,
      idOfSessionKey: localCatalogId,
      others,
      visit,
    })
    registerScopedActions(actions)
    return view
  }
  const desktop = targetId ? await desktopBinding(targetId) : null
  if (desktop) {
    const entry = desktopEntry(targetId)
    if (entry?.state === 'ended' || entry?.state === 'unavailable')
      return {
        ...emptySnapshot(entry.reason),
        key: targetId,
        session: desktop.session,
        name: entry.name,
        readOnly: true,
        connectionState: entry.state,
        rowVersion: entry.state,
      }
    try {
      const current = await currentView(since, desktop, false, viewer, preferences, true, others)
      if (!current) throw new Error('The desktop Inbox is unavailable.')
      return finalizeSessionSnapshot(current.snapshot, targetId, 'active', !current.canPublish)
    } catch (error) {
      return {
        ...emptySnapshot(error instanceof Error ? error.message : 'The desktop host is disconnected.'),
        key: targetId,
        session: desktop.session,
        readOnly: true,
        connectionState: 'disconnected',
        rowVersion: 'disconnected',
      }
    }
  }
  let saved = entries.get(targetId)
  if (!saved && id) {
    await sessionDirectory()
    saved = entries.get(targetId)
  }
  if (!saved)
    return {
      rowVersion: 'empty',
      ...emptySnapshot('This session is unavailable. Choose a session to continue.'),
      key: targetId,
      readOnly: true,
      connectionState: 'unavailable',
    }
  const { entry, binding } = saved
  if (entry.state !== 'active' && entry.state !== 'working' && entry.state !== 'waiting')
    return {
      rowVersion: 'empty',
      ...emptySnapshot(entry.reason),
      session: entry.session,
      name: entry.name,
      key: entry.id,
      connectionState: entry.state,
      readOnly: entry.readOnly,
    }
  try {
    const current = await currentView(since, binding, false, viewer, preferences, true, others)
    if (!current) throw new Error('The Inbox is unavailable.')
    const readOnly =
      process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2'
        ? !current.canPublish || current.envelope.remoteProtocol !== 2
        : entry.readOnly
    return finalizeSessionSnapshot(current.snapshot, entry.id, entry.state, readOnly)
  } catch (error) {
    const failed = classifySessionReadFailure(error, entry.agent)
    return {
      rowVersion: 'empty',
      ...emptySnapshot(failed.reason),
      session: entry.session,
      name: entry.name,
      key: entry.id,
      connectionState: failed.state,
      readOnly: true,
    }
  }
}

export async function selectedBinding(id: string): Promise<HostBinding> {
  let saved = entries.get(id)
  if (!saved) {
    const desktop = await desktopBinding(id)
    if (desktop) {
      const entry = desktopEntry(id)
      if (entry && !['active', 'working', 'waiting'].includes(entry.state))
        throw new Error('This agent session is unavailable.')
      return desktop
    }
    await sessionDirectory()
    saved = entries.get(id)
  }
  if (!saved || !['active', 'working', 'waiting'].includes(saved.entry.state))
    throw new Error('This agent session is unavailable.')
  return saved.binding
}
