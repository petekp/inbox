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
 */
export type DelegateSession = { parent: string | null }

/** One `terminal.list` call of herdr-core's API, which answers every live terminal with its labels. */
const LIST_REQUEST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.list', params: {} })

/** A terminal as `terminal.list` gives it. */
type TerminalListEntry = {
  address?: unknown
  name?: unknown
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
 * Picks, for each listed terminal, the address of the terminal whose session coordinates it, as
 * `core/remote/session-parent.ts:sessionParent` picks it among the terminals that run a session. `own` counts as one
 * before its inbox labels it, and so does each address in `elsewhere`, a terminal on another machine that runs one. A
 * label is tried at each address `addressesOf` gives, and the Herdr parent as the listing core names it. A coordinator
 * of a `fleet.domain` counts only while an agent runs in its terminal.
 */
function parentsIn(
  listed: TerminalListEntry[],
  own: string,
  elsewhere: ReadonlySet<string> = new Set(),
): (t: TerminalListEntry) => string | null {
  const sessions = listed.flatMap(t => {
    const label = t.labels[SESSION_LABEL]
    const sessionId = typeof label === 'string' && label !== '' ? label : null
    return typeof t.address === 'string' && (sessionId !== null || t.address === own)
      ? [{ address: t.address, sessionId, terminal: t }]
      : []
  })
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

  return t => {
    if (typeof t.address !== 'string') return null
    const machine = machineOfAddress(t.address)
    const claims = parentClaims(t)
    const find = (ref: string, from: 'label' | 'herdr'): string | null => {
      const addresses = from === 'label' ? addressesOf(ref, machine === 'local' ? null : machine, claims.herdr) : [ref]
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

/**
 * The delegate session the Herdr app terminal `target` runs, from the terminals `terminalList` reads: one whose claims
 * `core/remote/session-parent.ts:isDelegateClaims` counts and for which `parentsIn` picks a coordinator, as the session
 * tree groups it. `hc connect` reaches the core of the machine the terminal runs on, whose list holds that machine's
 * terminals only, so a claim that may name a terminal on another machine, as `<machine>/t7`, is read with `hc get`.
 * When every read answered and no coordinator runs, the session is the person's, as the tree shows it. When a read of a
 * possible coordinator failed, `parent` is null, so its asks are refused rather than given to the person. Null outside
 * an app terminal, and when no `hc` answers with a list it can read.
 */
export async function delegateSession(target: HerdrTarget | null, run: Run): Promise<DelegateSession | null> {
  if (target?.kind !== 'terminal') return null
  const listed = await terminalList(run, target.hc, target.terminal)
  const own = listed?.find(t => t.address === target.terminal)
  if (!listed || !own) return null
  const claims = parentClaims(own)
  if (!isDelegateClaims(claims)) return null
  const refs = [...claims.labels.flatMap(ref => addressesOf(ref, null, claims.herdr)), claims.herdr]
  const unlisted = [
    ...new Set(
      refs.filter((ref): ref is string => ref?.includes('/') === true && !listed.some(t => t.address === ref)),
    ),
  ]
  const reads = await Promise.all(unlisted.map(async ref => [ref, await sessionAt(run, target.hc, ref)] as const))
  const elsewhere = new Set(reads.flatMap(([ref, read]) => (read === 'session' ? [ref] : [])))
  const parent = parentsIn(listed, target.terminal, elsewhere)(own)
  if (parent !== null) return { parent }

  return reads.some(([, read]) => read === 'unknown') ? { parent: null } : null
}

/**
 * What `hc get` shows at `address`: `session` for a live terminal with an `inbox.session` label, `none` for another
 * terminal or one herdr-core does not know, and `unknown` when it could not answer, as when its machine is unreachable.
 */
async function sessionAt(run: Run, hcs: readonly string[], address: string): Promise<'session' | 'none' | 'unknown'> {
  for (const hc of hcs) {
    const r = await run([hc, 'get', address, '--json'], { cwd: '/', timeoutMs: HC_TIMEOUT_MS }).catch(() => null)
    if (r?.code === UNSTARTABLE_CODE) continue
    if (!r) return 'unknown'
    try {
      if (r.code !== 0) {
        const kind = (JSON.parse(r.stderr) as { error?: { kind?: unknown } } | null)?.error?.kind
        return kind === 'not_found' || kind === 'machine_unknown' ? 'none' : 'unknown'
      }
      const t: { state?: unknown; labels?: Record<string, unknown> } | null = JSON.parse(r.stdout)
      const sessionId = t?.labels?.[SESSION_LABEL]

      return t?.state === 'live' && typeof sessionId === 'string' && sessionId !== '' ? 'session' : 'none'
    } catch {
      return 'unknown'
    }
  }

  return 'unknown'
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
      status: HC_BLOCKED.has(state) ? 'blocked' : (HC_STATUSES.find(s => s === state) ?? 'unknown'),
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
