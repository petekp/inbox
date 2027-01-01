import type { DesktopBinding } from './desktop'
import { remoteHost } from './remote'
import { forgetRemoteClock } from './remote-clock'
import { createHash } from 'node:crypto'
import { basename, isAbsolute, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { isClientId } from '../../core/domain/client-features'
import { AGENT_PROGRAMS } from './agent-programs'
import { isSessionFile } from '../../core/view/session-files'
import { runtimeRoot } from '../tools/paths'
import { coreRequest, appHome, currentTerminal, demoEndpoint, listTerminals } from './core'
import type { CoreEndpoint, Terminal } from './core'

export type SessionBinding = CoreEndpoint & {
  session: string
  terminal: string
  appHome: string
  localAppHome?: string
  machine?: string
  machineId?: string
}

export type HostBinding = SessionBinding | DesktopBinding

/** The id the session list gives a Herdr session, which holds while it keeps its terminal. */
export const catalogIdOf = (b: SessionBinding): string =>
  createHash('sha256')
    .update(JSON.stringify([b.socket, b.appHome, b.terminal, b.session, ...(b.machine ? [b.machineId] : [])]))
    .digest('hex')

const saved: unknown = await readFile(resolve(runtimeRoot, 'session-connection.json'), 'utf8').then(
  text => JSON.parse(text),
  error => {
    if (error.code === 'ENOENT') return null
    throw error
  },
)

function readBinding(value: unknown): SessionBinding | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid session connection.')
  const v = value as Record<string, unknown>
  const validSession = typeof v.session === 'string' && isSessionFile(`${v.session}.json`)
  const remote = typeof v.terminal === 'string' ? remoteHost(v.terminal) : undefined
  const localTerminal = typeof v.terminal === 'string' && /^t[0-9a-z]+$/.test(v.terminal)
  const remoteTerminal =
    remote &&
    typeof v.terminal === 'string' &&
    v.terminal.startsWith(remote.name + '/') &&
    /^t[0-9a-z]+$/.test(v.terminal.slice(remote.name.length + 1))
  const validTerminal = localTerminal || remoteTerminal
  const validSocket = typeof v.socket === 'string' && isAbsolute(v.socket)
  const validHome = typeof v.appHome === 'string' && isAbsolute(v.appHome)
  if (!validSession || !validTerminal || !validSocket || !validHome) throw new Error('Invalid session connection.')
  return {
    source: 'herdr',
    session: v.session as string,
    terminal: v.terminal as string,
    socket: v.socket as string,
    appHome: remoteTerminal ? remote!.appHome : (v.appHome as string),
    ...(remoteTerminal ? { localAppHome: v.appHome as string, machine: remote!.name, machineId: remote!.id } : {}),
  }
}

const configured = readBinding(saved)

export async function activeBinding(): Promise<SessionBinding | null> {
  if (configured) return configured
  const terminal = await currentTerminal()
  const session = terminal?.labels['inbox.session']
  if (!terminal || !session || !isSessionFile(`${session}.json`)) return null
  return { ...demoEndpoint, appHome, session, terminal: terminal.address }
}

/** Herdr answers, and the terminal no longer runs the session. */
export class SessionLeftError extends Error {
  constructor() {
    super('This agent session is no longer connected. Replies remain attached to it.')
    this.name = 'SessionLeftError'
  }
}

export async function boundTerminal(binding: SessionBinding, fresh = false): Promise<Terminal> {
  let terminal: Terminal | undefined
  if (binding.machine) {
    const { machines } = await coreRequest('machine.list', {}, binding)
    const machine = machines.find(m => m.name === binding.machine && m.id === binding.machineId)
    if (!machine || machine.state !== 'connected') {
      forgetRemoteClock(binding)
      throw new Error('The agent host is disconnected.')
    }
    const local = binding.terminal.slice(binding.machine.length + 1)
    terminal = await coreRequest('terminal.get', { terminal: `${binding.machineId}/${local}` }, binding)
  } else {
    terminal = (await listTerminals(binding, fresh)).find(t => t.address === binding.terminal)
  }
  const sameSession = terminal?.labels?.['inbox.session'] === binding.session
  const runningAgent =
    terminal?.state === 'live' &&
    (verifiedAgent(terminal) ||
      (!binding.machine && binding.source === 'demo' && terminal.status?.app === 'claude-code'))
  if (!terminal || !sameSession || !runningAgent) throw new SessionLeftError()
  return terminal
}

/** Whether the bridge can reach the terminal's agent: one its program verifies, or in the demo, a local Claude Code. */
export function supportedAgent(terminal: Terminal, source: HostBinding['source']): boolean {
  const isLocal = /^t[0-9a-z]+$/.test(terminal.address)
  return verifiedAgent(terminal) || (isLocal && source === 'demo' && terminal.status?.app === 'claude-code')
}

/**
 * Whether the catalog lists the terminal: it is live, not at a shell prompt, and runs a session or an agent that reports
 * itself. On this computer, a terminal that reports zsh is listed only when the bridge can reach its agent.
 */
export function listsAsAgent(terminal: Terminal, source: HostBinding['source']): boolean {
  const sessionId = terminal.labels?.['inbox.session'] ?? ''
  const runsSession = sessionId !== '' && isSessionFile(`${sessionId}.json`)
  const isAtShell = ['zsh', 'bash', 'sh', 'fish', 'nu'].includes(basename(terminal.foreground?.argv[0] ?? ''))
  if (terminal.state !== 'live' || isAtShell || (!runsSession && !terminal.status?.app)) return false
  const isLocal = /^t[0-9a-z]+$/.test(terminal.address)
  return !(isLocal && !supportedAgent(terminal, source) && terminal.status?.app === 'zsh')
}

/** Whether the terminal reports a client the bridge knows, whatever its foreground program. */
export const knownAgent = (terminal: Terminal): boolean => isClientId(terminal.status?.app ?? '')

export function verifiedAgent(terminal: Terminal): boolean {
  const app = terminal.status?.app ?? ''
  return isClientId(app) && basename(terminal.foreground?.argv[0] ?? '') === AGENT_PROGRAMS[app]
}
