import { PANEL_LABEL, PANEL_OPENED_LABEL, PANEL_REQUEST_LABEL } from '../../core/remote/herdr-labels'
import { addressOn, machineOf } from './machine'

/** The `shared()` key under which every copy of the look in the app keeps what it did for each panel request. */
const PANEL_REQUESTS_KEY = 'inbox.panel-requests'

/** The `shared()` key that holds this app's id, which its claims carry. */
const APP_ID_KEY = 'inbox.app-id'

/**
 * The label an app sets on a requesting terminal, as `<id>:<app id>`, before it splits. Two Herdr apps connected to the
 * same machine both see the request, and the terminal keeps the last claim written, so only the app it names splits.
 */
const CLAIM_LABEL = 'inbox.panel-claim'

/** How often each copy of the look checks the terminals for a request, shown or not. */
const REQUEST_TICK_MS = 2_000

/** How long a claim must read as this app's before it splits, so a claim another app wrote at the same time lands first. */
export const CLAIM_HOLD_MS = 4_000

/** How long the look waits for a label it set to show before it sets it again, at most `MAX_TRIES` times in all. */
export const RETRY_MS = 30_000
const MAX_TRIES = 3

/** How long the look waits for a split's panel to show in `panes()` before it stops waiting and leaves it unanswered. */
export const SPLIT_WAIT_MS = 60_000

/** How long the look remembers a request whose terminal it no longer sees, as when its machine is gone. */
const FORGET_MS = 24 * 60 * 60 * 1000

const REQUEST_ID = /^[a-z0-9]{1,32}$/

type Terminal = { address: string; state?: unknown; labels?: Record<string, string | undefined> | null }
type Pane = { pane: string; tab: string; terminal?: string | null; mod?: string | null }
type Machine = { name: string | null; layout: string }

/**
 * What the look did for a request, by `<terminal> <id>`, and when. `claim` set the claim label `tries` times, and
 * `heldFrom` is when it first read as this app's. `split` ran a split in `tab`, which then held the inbox panes
 * `before`. `answered` set the answer labels `tries` times, naming `panel` when the look split it. `done` saw the
 * answer on the terminal. `lost` saw another app's claim, and `unanswered` gave up. Nothing but `claim` and
 * `answered` is ever sent again, so a request gets at most one split.
 */
type Acted =
  | { step: 'claim'; at: number; tries: number; heldFrom?: number }
  | { step: 'split'; at: number; tab: string; before: string[] }
  | { step: 'answered'; at: number; tries: number; panel: string | null }
  | { step: 'done' | 'lost' | 'unanswered'; at: number }

type PanelStep =
  { step: 'split'; pane: string; terminal: string } | { step: 'label'; terminal: string; pairs: string[] }

type Seen = { terminals: readonly Terminal[]; panes: readonly Pane[]; machines: readonly Machine[] }

/** A pane id as labels on the terminal's own machine name it, without the machine prefix Herdr gives it here. */
const bareOf = (machine: string | null, pane: string) =>
  machine !== null && pane.startsWith(`${machine}/`) ? pane.slice(machine.length + 1) : pane

/** The pane a terminal's `inbox.panel` label names, as Herdr names it here. */
const labelledPane = (t: Terminal) => {
  const pane = t.labels?.[PANEL_LABEL]
  return pane ? addressOn(machineOf(t.address), pane) : null
}

/** The open request on a terminal that may make one: a live terminal with `fleet.domain` and a valid id. */
function requestOf(t: Terminal): string | null {
  const id = t.labels?.[PANEL_REQUEST_LABEL]
  const canAsk = t.state === 'live' && Boolean(t.labels?.['fleet.domain'])

  return canAsk && id !== undefined && REQUEST_ID.test(id) ? id : null
}

/**
 * What to do now for each panel request, and what to remember. A request waits while its machine is not ready or its
 * terminal has no pane. A terminal whose `inbox.panel` label names an inbox pane in its own tab gets only the answer.
 * Otherwise this app claims the request, and splits a panel beside the terminal's pane once its claim has held. One
 * split waits at a time in a tab, so the new inbox pane there is the one it split, unless another terminal's label names
 * it. Herdr's `run` returns no pane, so the look reads the new pane from `panes()`. It then answers with
 * `inbox.panel-opened` and names the pane in `inbox.panel`. It sets a label again when it does not show, and never
 * splits twice. A request is done once both labels show, so a later request finds the pane it split. A request leaves
 * the memory once its terminal shows without it, or after `FORGET_MS` unseen.
 */
function panelRequestSteps(seen: Seen, acted: Readonly<Record<string, Acted>>, app: string, now: number) {
  const ready = new Set(seen.machines.flatMap(m => (m.layout === 'ready' ? [m.name] : [])))
  const named = new Set(seen.terminals.flatMap(t => labelledPane(t) ?? []))
  const splitTabs = new Set(
    Object.values(acted).flatMap(a => (a.step === 'split' && now - a.at < SPLIT_WAIT_MS ? [a.tab] : [])),
  )
  const kept: Record<string, Acted> = {}
  const steps: PanelStep[] = []
  const due = (a: { at: number; tries: number }) => now - a.at >= RETRY_MS && a.tries < MAX_TRIES

  for (const t of seen.terminals) {
    const id = requestOf(t)
    if (id === null) continue
    const key = `${t.address} ${id}`
    const machine = machineOf(t.address)
    const last = acted[key]
    const own = seen.panes.find(p => p.terminal === t.address)
    const claim = t.labels?.[CLAIM_LABEL]
    const isClaimedElsewhere = claim?.startsWith(`${id}:`) === true && claim !== `${id}:${app}`
    const label = (...pairs: string[]) => steps.push({ step: 'label', terminal: t.address, pairs })
    const answer = (panel: string | null, tries = 1) => {
      kept[key] = { step: 'answered', at: now, tries, panel }
      const opened = `${PANEL_OPENED_LABEL}=${id}`
      const unclaim = claim === `${id}:${app}` ? [`${CLAIM_LABEL}=`] : []
      label(...(panel === null ? [] : [`${PANEL_LABEL}=${panel}`]), opened, ...unclaim)
    }
    const panelOpen = () =>
      own && seen.panes.some(p => p.pane === labelledPane(t) && p.tab === own.tab && p.mod === 'inbox')
    const split = (held: Acted) => {
      if (!own || splitTabs.has(own.tab)) return void (kept[key] = held)
      const before = seen.panes.flatMap(p => (p.tab === own.tab && p.mod === 'inbox' ? [p.pane] : []))
      splitTabs.add(own.tab)
      kept[key] = { step: 'split', at: now, tab: own.tab, before }
      steps.push({ step: 'split', pane: own.pane, terminal: t.address })
    }

    const isPanelUnlabelled = last?.step === 'answered' && last.panel !== null && t.labels?.[PANEL_LABEL] !== last.panel
    if (t.labels?.[PANEL_OPENED_LABEL] === id && !isPanelUnlabelled)
      kept[key] = last?.step === 'done' ? last : { step: 'done', at: now }
    else if (!ready.has(machine)) {
      if (last) kept[key] = last
    } else if (!last) {
      if (isClaimedElsewhere) kept[key] = { step: 'lost', at: now }
      else if (panelOpen()) answer(null)
      else if (own) {
        kept[key] = { step: 'claim', at: now, tries: 1 }
        label(`${CLAIM_LABEL}=${id}:${app}`)
      }
    } else if (last.step === 'claim') {
      const heldFrom = last.heldFrom ?? now
      if (isClaimedElsewhere) kept[key] = { step: 'lost', at: now }
      else if (claim !== `${id}:${app}`) {
        kept[key] = due(last) ? { step: 'claim', at: now, tries: last.tries + 1 } : last
        if (due(last)) label(`${CLAIM_LABEL}=${id}:${app}`)
        else if (last.tries >= MAX_TRIES && now - last.at >= RETRY_MS) kept[key] = { step: 'unanswered', at: now }
      } else if (panelOpen()) answer(null)
      else if (now - heldFrom >= CLAIM_HOLD_MS) split({ ...last, heldFrom })
      else kept[key] = { ...last, heldFrom }
    } else if (last.step === 'split') {
      const isNew = (p: Pane) =>
        p.tab === last.tab && p.mod === 'inbox' && !last.before.includes(p.pane) && !named.has(p.pane)
      const panel = seen.panes.find(isNew)
      if (panel) answer(bareOf(machine, panel.pane))
      else kept[key] = now - last.at >= SPLIT_WAIT_MS ? { step: 'unanswered', at: now } : last
    } else if (last.step === 'answered' && due(last)) answer(last.panel, last.tries + 1)
    else kept[key] = last
  }
  for (const [key, last] of Object.entries(acted)) {
    const address = key.slice(0, key.indexOf(' '))
    const isSeenWithout = ready.has(machineOf(address)) && seen.terminals.some(t => t.address === address)
    if (!(key in kept) && !isSeenWithout && now - last.at < FORGET_MS) kept[key] = last
  }

  return { acted: kept, steps }
}

/** The Herdr app calls the requests use. Herdr apps before `machines` or `shared` have none, and then nothing acts. */
export type PanelRequestCalls = {
  terminals(): readonly Readonly<Record<string, unknown>>[]
  panes(): readonly Pane[]
  machines?: () => readonly Machine[]
  shared?: (key: string) => unknown
  setShared?: (key: string, value: unknown) => unknown
  run(name: string, args?: Record<string, unknown>): unknown
  hc(args: string[]): Promise<unknown>
}

const storedOf = (value: unknown): Record<string, Acted> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Acted>) : {}

/** This app's id from `shared()`, made once. */
function appIdOf(shared: (key: string) => unknown, setShared: (key: string, value: unknown) => unknown): string {
  const stored = shared(APP_ID_KEY)
  if (typeof stored === 'string' && /^[a-z0-9]+$/.test(stored)) return stored
  const made = Math.random().toString(36).slice(2, 12) || 'app'
  setShared(APP_ID_KEY, made)
  return made
}

/**
 * Acts on the panel requests now. It reads what was done from `shared()`, which every copy of the look in the app reads,
 * and writes what it does there before it runs anything, with no wait between, so one copy acts on each request.
 */
export async function answerPanelRequests(calls: PanelRequestCalls, now: number): Promise<void> {
  const { machines, shared, setShared } = calls
  if (!machines || !shared || !setShared) return
  const app = appIdOf(shared, setShared)
  const stored = storedOf(shared(PANEL_REQUESTS_KEY))
  const terminals = calls
    .terminals()
    .flatMap(({ address, state, labels }) =>
      typeof address === 'string' ? [{ address, state, labels: labels as Terminal['labels'] }] : [],
    )
  const seen = { terminals, panes: calls.panes(), machines: machines() }
  const { acted, steps } = panelRequestSteps(seen, stored, app, now)
  if (JSON.stringify(acted) !== JSON.stringify(stored)) setShared(PANEL_REQUESTS_KEY, acted)
  for (const s of steps) {
    if (s.step === 'split') {
      try {
        calls.run('pane.split', { direction: 'right', pane: s.pane, mod: 'inbox', props: { beside: s.terminal } })
      } catch {
        /* Pane may have closed before the split ran. */
      }
      continue
    }
    for (const pair of s.pairs) await calls.hc(['label', s.terminal, pair]).catch(() => null)
  }
}

type RequestContext = {
  spawn(body: () => unknown): unknown
  timer: { every(ms: number, fn: (cx: RequestContext) => void): unknown }
}

/** Checks for panel requests each `REQUEST_TICK_MS`. `herdr-app check` loads the mod once and ends, so it starts nothing. */
export function startPanelRequests(calls: PanelRequestCalls, isChecking: () => boolean, cx: RequestContext): void {
  if (isChecking()) return
  cx.timer.every(REQUEST_TICK_MS, cx => cx.spawn(() => answerPanelRequests(calls, Date.now())))
}
