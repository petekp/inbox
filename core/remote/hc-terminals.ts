import { UNSTARTABLE_CODE } from '../domain/gh'
import type { Run } from '../domain/gh'
import type { HerdrAgent, HerdrStatus, HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import { addressesOf, domainCoordinatorFinder, isDelegateClaims, parentClaims, sessionParent } from './session-parent'

const HC_TIMEOUT_MS = 5000

const HC_STATUSES: readonly HerdrStatus[] = ['idle', 'working', 'blocked', 'done']

/** A terminal `hc` reports as blocked on the person: a question, an approval, or an error. */
const HC_BLOCKED = new Set(['blocked', 'error'])

/** The label a terminal's inbox publishes its Status focus under. */
const FOCUS_LABEL = 'inbox.focus'

/**
 * The agents `hc ls` lists as children of the Herdr app terminal this session runs in, by name, or by address when a
 * terminal has none. Each the Status holds as running takes the focus its own inbox published and the last note it
 * reported, from `hc get`, so a finished or unknown terminal costs no call. Null
 * when no `hc` starts or its answer cannot be read. `hc` finds its core from the terminal's environment, so the command
 * runs in `/`, which always exists.
 */
export async function delegatesInHc(
  target: Extract<HerdrTarget, { kind: 'terminal' }>,
  run: Run,
  isRunning: (name: string) => boolean,
): Promise<Map<string, HerdrAgent> | null> {
  for (const hc of target.hc) {
    const r = await run([hc, 'ls', '--json'], { cwd: '/', timeoutMs: HC_TIMEOUT_MS })
    if (r.code === UNSTARTABLE_CODE) continue
    const listed = r.code === 0 ? childAgents(r.stdout, target.terminal) : null
    if (listed === null) return null
    const detailed = await Promise.all(
      [...listed].map(
        async ([key, { address, agent }]) =>
          [key, isRunning(key) ? { ...agent, ...(await described(hc, address, run)) } : agent] as const,
      ),
    )

    return new Map(detailed)
  }

  return null
}

/**
 * A delegate session: one that another session started to do part of its work, whose questions and tasks go to that
 * session rather than to the person. `parent` is the Herdr terminal of the session that coordinates it, when one runs.
 */
export type DelegateSession = { parent: string | null }

/** One `terminal.list` call of herdr-core's API, which answers every live terminal with its labels. */
const LIST_REQUEST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.list', params: {} })

/** A terminal as `terminal.list` gives it. */
type TerminalListEntry = {
  address?: unknown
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
 * The delegate session the Herdr app terminal `target` runs, from the terminals `terminalList` reads. A terminal is a
 * delegate's as `core/remote/session-parent.ts:isDelegateClaims` says, and its `parent` is the terminal of the session
 * `sessionParent` picks among the terminals that run a session, the same pick the session tree groups by. A
 * coordinator of its `fleet.domain` counts only while an agent runs in its terminal. Null outside an app terminal, and
 * when no `hc` answers with a list it can read.
 */
export async function delegateSession(target: HerdrTarget | null, run: Run): Promise<DelegateSession | null> {
  if (target?.kind !== 'terminal') return null
  const listed = await terminalList(run, target.hc, target.terminal)
  const own = listed?.find(t => t.address === target.terminal)
  if (!listed || !own) return null
  const claims = parentClaims(own)
  if (!isDelegateClaims(claims)) return null
  const sessions = listed.flatMap(t => {
    const sessionId = t.labels[SESSION_LABEL]
    return typeof t.address === 'string' && typeof sessionId === 'string' && sessionId !== ''
      ? [{ address: t.address, sessionId, terminal: t }]
      : []
  })
  const machine = machineOfAddress(target.terminal)
  const find = (ref: string): string | null => {
    const addresses = addressesOf(ref, machine === 'local' ? null : machine)
    const byAddress = addresses.map(a => sessions.find(s => s.address === a)).find(s => s !== undefined)
    if (byAddress) return byAddress.address
    const parts = ref.split(':')
    const sessionId = parts.length >= 3 ? parts.slice(2).join(':') : ref
    const named = sessions.filter(s => s.sessionId === sessionId)
    return named.length === 1 ? (named[0]?.address ?? null) : null
  }
  const domainCoordinator = domainCoordinatorFinder<string>(
    sessions.flatMap(({ address, terminal }) => {
      const { role, domain } = parentClaims(terminal)
      const status = terminal.status as { app?: unknown } | null | undefined
      const isAgentRunning = terminal.state === 'live' && typeof status?.app === 'string'
      return role === 'coordinator' && domain !== null && isAgentRunning
        ? [{ key: address, machine: machineOfAddress(address), domain }]
        : []
    }),
  )
  const parent = sessionParent<string>(claims, find, domain => domainCoordinator(domain, machine), target.terminal)

  return { parent: parent?.key ?? null }
}

/** The machine a terminal address names before its slash, or `local` for a terminal on this computer. */
function machineOfAddress(address: string): string {
  const slash = address.indexOf('/')

  return slash > 0 ? address.slice(0, slash) : 'local'
}

/**
 * `delegateSession`, read again at each call, so a label set after the terminal started, such as a coordinator's
 * `fleet.role`, counts from the next call. Null when the read throws.
 */
export function delegateReader(target: HerdrTarget | null, run: Run): () => Promise<DelegateSession | null> {
  return () => delegateSession(target, run).catch(() => null)
}

/** What `hc get` says about a terminal beyond its status: the focus its inbox published and its last note. */
async function described(hc: string, address: string, run: Run): Promise<Pick<HerdrAgent, 'focus' | 'note'>> {
  const r = await run([hc, 'get', address, '--json'], { cwd: '/', timeoutMs: HC_TIMEOUT_MS })
  if (r.code !== 0) return { focus: null, note: null }
  try {
    const t: { labels?: Record<string, unknown>; status?: { msg?: unknown } } = JSON.parse(r.stdout)
    const focus = t?.labels?.[FOCUS_LABEL]
    const note = t?.status?.msg

    return {
      focus: typeof focus === 'string' && focus.trim() ? focus.trim() : null,
      note: typeof note === 'string' && note.trim() ? note.trim() : null,
    }
  } catch {
    return { focus: null, note: null }
  }
}

type ListedTerminal = { address?: unknown; name?: unknown; parent?: unknown; status?: unknown }

/**
 * Each terminal in `hc ls --json` output that has `parent` as its parent and a status, so a shell or another program
 * never counts, with its address. Null when `stdout` is not that output.
 */
function childAgents(stdout: string, parent: string): Map<string, { address: string; agent: HerdrAgent }> | null {
  try {
    const terminals: unknown = JSON.parse(stdout)?.terminals
    if (!Array.isArray(terminals)) return null
    const agents = new Map<string, { address: string; agent: HerdrAgent }>()
    for (const t of terminals as ListedTerminal[]) {
      const key = typeof t?.name === 'string' && t.name ? t.name : t?.address
      if (
        typeof key !== 'string' ||
        typeof t.address !== 'string' ||
        t.parent !== parent ||
        typeof t.status !== 'string'
      )
        continue
      const status = HC_BLOCKED.has(t.status) ? 'blocked' : (HC_STATUSES.find(s => s === t.status) ?? 'unknown')
      agents.set(key, { address: t.address, agent: { status, focus: null, isChild: true } })
    }

    return agents
  } catch {
    return null
  }
}
