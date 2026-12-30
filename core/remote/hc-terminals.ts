import { UNSTARTABLE_CODE } from '../domain/gh'
import type { Run } from '../domain/gh'
import type { HerdrAgent, HerdrStatus, HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import {
  addressesOf,
  domainCoordinatorFinder,
  isAgentRunning,
  isBlockedState,
  isDelegateClaims,
  parentClaims,
  sessionParent,
  type AgentTerminal,
  type ParentClaims,
} from './session-parent'

const HC_TIMEOUT_MS = 5000

const HC_STATUSES: readonly HerdrStatus[] = ['idle', 'working', 'blocked', 'done']

/** The label a terminal's inbox publishes its Status focus under. */
const FOCUS_LABEL = 'inbox.focus'

/**
 * The agents running as children of the Herdr app terminal this session runs in, by name, or by address when a terminal
 * has none, from the terminals `terminalList` reads. A child is a terminal whose session `sessionParent` places under
 * this one, the same pick the session tree groups by. Each the Status holds as running takes the focus its own inbox
 * published and the last note it reported. Null when no `hc` answers with a list it can read.
 */
export async function delegatesInHc(
  target: Extract<HerdrTarget, { kind: 'terminal' }>,
  run: Run,
  isRunning: (name: string) => boolean,
): Promise<Map<string, HerdrAgent> | null> {
  const listed = await terminalList(run, target.hc, target.terminal)

  return listed ? childAgents(listed, target.terminal, isRunning) : null
}

/**
 * A delegate session: one that another session started to do part of its work, whose questions and tasks go to that
 * session rather than to the person. `parent` is the Herdr terminal of the session that coordinates it, when one runs.
 * `brief` is the path in its terminal's `fleet.brief` label, when it has one. That file says where its asks go.
 */
export type DelegateSession = { parent: string | null; brief?: string }

/** One `terminal.list` call of herdr-core's API, which answers every live terminal with its labels. */
const LIST_REQUEST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.list', params: {} })

/** A terminal as `terminal.list` gives it. */
export type TerminalListEntry = {
  address?: unknown
  name?: unknown
  title?: unknown
  parent?: unknown
  state?: unknown
  status?: unknown
  labels: Record<string, unknown>
}

/**
 * The terminals in what `hc connect` printed. Null unless the list holds `ownTerminal` and gives every terminal a
 * `labels` object, since a list from another herdr-core, or one without labels, would make live sessions look unnamed.
 */
function listedIn(stdout: string, ownTerminal: string): TerminalListEntry[] | null {
  for (const line of stdout.split('\n')) {
    try {
      const terminals: unknown = (JSON.parse(line) as { result?: { terminals?: unknown } } | null)?.result?.terminals
      if (!Array.isArray(terminals)) continue
      const listed = terminals as ({ address?: unknown; labels?: unknown } | null)[]
      const isEveryLabelled = listed.every(t => typeof t?.labels === 'object' && t.labels !== null)
      const isOwnListed = listed.some(t => t?.address === ownTerminal)

      return isEveryLabelled && isOwnListed ? (listed as TerminalListEntry[]) : null
    } catch {
      continue
    }
  }

  return null
}

/**
 * Every live terminal with its labels. `hc ls` prints no labels, so this sends one `terminal.list` request to
 * `hc connect`, through `sh` since a host's `run` passes no input. It tries each `hc` in turn, and resolves null when
 * none answers with a list that holds `ownTerminal` and every terminal's labels.
 */
export async function terminalList(
  run: Run,
  hcs: readonly string[],
  ownTerminal: string,
): Promise<TerminalListEntry[] | null> {
  for (const hc of hcs) {
    const r = await run(['/bin/sh', '-c', 'printf "%s\\n" "$1" | "$0" connect', hc, LIST_REQUEST], {
      cwd: '/',
      timeoutMs: HC_TIMEOUT_MS,
    }).catch(() => null)
    const listed = r?.code === 0 ? listedIn(r.stdout, ownTerminal) : null
    if (listed) return listed
  }

  return null
}

/**
 * The terminals of connected machines that `hc ls` lists, each at an address that starts with its machine, or null when no
 * `hc` answers with a list. `where` is its space and tab.
 */
export async function terminalsElsewhere(
  run: Run,
  hcs: readonly string[],
): Promise<{ address: string; where: string | null; name: string | null }[] | null> {
  const textIn = (value: unknown) => (typeof value === 'string' ? value : null)
  for (const hc of hcs) {
    const r = await run([hc, 'ls', '--json'], { cwd: '/', timeoutMs: HC_TIMEOUT_MS }).catch(() => null)
    try {
      const listed = r?.code === 0 ? (JSON.parse(r.stdout) as { terminals?: unknown } | null)?.terminals : null
      if (!Array.isArray(listed)) continue
      return (listed as ({ address?: unknown; where?: unknown; name?: unknown } | null)[]).flatMap(t => {
        const address = textIn(t?.address)
        return address?.includes('/') ? [{ address, where: textIn(t?.where), name: textIn(t?.name) }] : []
      })
    } catch {
      continue
    }
  }

  return null
}

/** A terminal as `terminal.list` lists it or `hc get --json` shows it. Both give the same record. */
type TerminalRecord = AgentTerminal & { labels?: unknown }

/** The terminal's `inbox.session` label, or null when it has none. */
function sessionIdOf(t: TerminalRecord): string | null {
  const label =
    typeof t.labels === 'object' && t.labels !== null ? (t.labels as Record<string, unknown>)[SESSION_LABEL] : null

  return typeof label === 'string' && label !== '' ? label : null
}

/** Whether a terminal runs a session: it has an `inbox.session` label and an agent runs in it. */
export function isRunningSession(t: TerminalRecord): boolean {
  return sessionIdOf(t) !== null && isAgentRunning(t)
}

/**
 * Picks, for each listed terminal, the address of the terminal whose session coordinates it, as
 * `core/remote/session-parent.ts:sessionParent` picks it among the terminals where an agent runs a session. `own` counts
 * as one before its inbox labels it, and so does each address in `elsewhere`, a terminal on another machine that runs
 * one. A label is tried at each address `addressesOf` gives, and the Herdr parent as the listing core names it. A caller
 * that counts only some of a terminal's claims passes those as `claims`.
 */
export function parentsIn(
  listed: TerminalListEntry[],
  own: string | null,
  elsewhere: ReadonlySet<string> = new Set(),
): (t: TerminalListEntry, claims?: ParentClaims) => string | null {
  const sessions = listed.flatMap(t =>
    typeof t.address === 'string' && (isRunningSession(t) || t.address === own)
      ? [{ address: t.address, sessionId: sessionIdOf(t), terminal: t }]
      : [],
  )
  const domainCoordinator = domainCoordinatorFinder<string>(
    sessions.flatMap(({ address, terminal }) => {
      const { role, domain } = parentClaims(terminal)
      return role === 'coordinator' && domain !== null && isAgentRunning(terminal)
        ? [{ key: address, machine: machineOfAddress(address), domain }]
        : []
    }),
  )

  return (t, claims = parentClaims(t)) => {
    if (typeof t.address !== 'string') return null
    const machine = machineOfAddress(t.address)
    const herdrParent = parentClaims(t).herdr
    const find = (ref: string, from: 'label' | 'herdr'): string | null => {
      const addresses = from === 'label' ? addressesOf(ref, machine === 'local' ? null : machine, herdrParent) : [ref]
      const byAddress = addresses.find(a => elsewhere.has(a) || sessions.some(s => s.address === a))
      if (byAddress) return byAddress
      const parts = ref.split(':')
      const sessionId = parts.length >= 3 ? parts.slice(2).join(':') : ref
      const named = sessions.filter(s => s.sessionId === sessionId)
      return named.length === 1 ? (named[0]?.address ?? null) : null
    }

    return sessionParent<string>(claims, find, d => domainCoordinator(d, machine), t.address)?.key ?? null
  }
}

/** A delegate lookup that could not read whether the session is a delegate, as when `hc` timed out. */
export const DELEGATE_UNREAD = 'unread' as const

/** Whether a session is a delegate: the delegate session, null when it is not one, or `DELEGATE_UNREAD`. */
export type DelegateRead = DelegateSession | null | typeof DELEGATE_UNREAD

/** The delegate session `read` found, with a lookup that could not read counted as no delegate. */
export function delegateOf(read: DelegateRead): DelegateSession | null {
  return read === DELEGATE_UNREAD ? null : read
}

/**
 * The delegate session the Herdr app terminal `target` runs, as `readDelegateSession` reads it, with a lookup that
 * could not read counted as no delegate, so the asks are the person's.
 */
export async function delegateSession(target: HerdrTarget | null, run: Run): Promise<DelegateSession | null> {
  return delegateOf(await readDelegateSession(target, run))
}

/**
 * The delegate session the Herdr app terminal `target` runs, from the terminals `terminalList` reads: one whose labels
 * `core/remote/session-parent.ts:isDelegateClaims` counts and for which `parentsIn` picks a running coordinator. The
 * parent Herdr names counts only to pick among several coordinators of the terminal's `fleet.domain`, since a person can
 * start their own agent from another agent's terminal. The session tree still groups by it. `hc connect` reaches the core of the machine the terminal runs on, whose list holds
 * that machine's terminals only, so a label that may name a terminal on another machine, as `<machine>/t7`, is read with
 * `hc get`. Null outside an app terminal and when no coordinator runs. `DELEGATE_UNREAD` when no `hc` answers with a
 * list that holds this terminal, or when no running coordinator was found and a claimed terminal could not be read.
 */
export async function readDelegateSession(target: HerdrTarget | null, run: Run): Promise<DelegateRead> {
  if (target?.kind !== 'terminal') return null
  const listed = await terminalList(run, target.hc, target.terminal)
  const own = listed?.find(t => t.address === target.terminal)
  if (!listed || !own) return DELEGATE_UNREAD
  const { herdr, ...labelled } = parentClaims(own)
  const starter = parentClaims(listed.find(t => t.address === herdr))
  const isStartedByDomain =
    labelled.domain !== null && starter.role === 'coordinator' && starter.domain === labelled.domain
  const claims = { ...labelled, herdr: isStartedByDomain ? herdr : null }
  if (!isDelegateClaims(claims)) return null
  const refs = claims.labels.flatMap(ref => addressesOf(ref, null, herdr))
  const unlisted = [...new Set(refs.filter(ref => ref.includes('/') && !listed.some(t => t.address === ref)))]
  const reads = await Promise.all(unlisted.map(async ref => ({ ref, runs: await runsSession(run, target.hc, ref) })))
  const running = new Set(reads.filter(r => r.runs === true).map(r => r.ref))
  const parent = parentsIn(listed, target.terminal, running)(own, claims)
  const brief = textOf(own.labels['fleet.brief'])?.replace(/\p{Cc}+/gu, ' ')
  if (parent !== null) return brief ? { parent, brief } : { parent }

  return reads.some(r => r.runs === null) ? DELEGATE_UNREAD : null
}

/**
 * Whether `hc get` shows the terminal at `address` running a session: false when it shows one that runs none or finds
 * none, and null when it cannot answer.
 */
async function runsSession(run: Run, hcs: readonly string[], address: string): Promise<boolean | null> {
  for (const hc of hcs) {
    const r = await run([hc, 'get', address, '--json'], { cwd: '/', timeoutMs: HC_TIMEOUT_MS }).catch(() => null)
    if (r?.code === UNSTARTABLE_CODE) continue
    if (r?.code !== 0) return (r?.stderr ?? '').includes('"not_found"') ? false : null
    try {
      const t: unknown = JSON.parse(r.stdout)

      return typeof t === 'object' && t !== null && isRunningSession(t)
    } catch {
      return null
    }
  }

  return null
}

/** The machine a terminal address names before its slash, or `local` for a terminal on this computer. */
function machineOfAddress(address: string): string {
  const slash = address.indexOf('/')

  return slash > 0 ? address.slice(0, slash) : 'local'
}

/** A label or note as text, or null when it is empty or not text. */
function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Each listed terminal that `parentsIn` places under `own`, that is a delegate's by `isDelegateClaims`, so a coordinator
 * under a meta-coordinator never counts, and that has a status, so a shell or another program never counts. One the Status holds as running, by `isRunning`, takes its `inbox.focus` label and last note.
 */
function childAgents(
  listed: TerminalListEntry[],
  own: string,
  isRunning: (name: string) => boolean,
): Map<string, HerdrAgent> {
  const parentOf = parentsIn(listed, own)
  const agents = new Map<string, HerdrAgent>()
  for (const t of listed) {
    const key = typeof t.name === 'string' && t.name ? t.name : t.address
    const status = t.status as { state?: unknown; msg?: unknown } | null | undefined
    const state = status?.state
    const isDelegate = isDelegateClaims(parentClaims(t))
    if (typeof key !== 'string' || typeof state !== 'string' || !isDelegate || parentOf(t) !== own) continue
    const agent: HerdrAgent = {
      status: isBlockedState(state) ? 'blocked' : (HC_STATUSES.find(s => s === state) ?? 'unknown'),
      focus: null,
      isChild: true,
    }
    agents.set(
      key,
      isRunning(key) ? { ...agent, focus: textOf(t.labels[FOCUS_LABEL]), note: textOf(status?.msg) } : agent,
    )
  }

  return agents
}
