import type { Run } from '../domain/gh'
import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../domain/gh'
import type { HerdrTarget } from './herdr'
import { PANEL_LABEL } from './herdr-labels'
import { joinPath } from '../domain/local-paths'

const HERDR_APP_TIMEOUT_MS = 5000

/**
 * The longest an open's commands may take up to its split, and after it, so a host's hook, which agy stops at 30 s,
 * never waits on it. The time after the split is its own, so a slow start still leaves time to give the keys back.
 */
const BEFORE_SPLIT_BUDGET_MS = 8000
const AFTER_SPLIT_BUDGET_MS = 6000

/** What `herdr-app do pane.split` prints, after its command name, for arguments the app does not know. */
const PROPS_REFUSED = /unknown argument\(s\):[^;]*\bprops\b/

/** What `herdr-app do pane.focus` prints for a pane id the app no longer has. */
const NO_SUCH_PANE = 'no such pane'

/** What `herdr-app do pane.resize` prints for a pane id the app no longer has. */
const NO_PANE = /^no pane "/

type AppTerminal = Extract<HerdrTarget, { kind: 'terminal' }>

/**
 * What the host's open action did in a Herdr app terminal. `opened` split a new panel beside the terminal. `focused`
 * focused the panel the label or the last open named, and `shown` found that panel still there but could not focus it.
 * `unsure` ran a split that may have opened a panel without naming it.
 */
type HerdrOpen = { is: 'opened' | 'focused' | 'shown'; pane: string } | { is: 'not-opened' | 'unsure'; why: string }

/**
 * What opening the panel needs from its host. `isFile` says whether a path names a file, following links, and writes
 * nothing, since a person's `mods/inbox` can be a link to a build they keep elsewhere.
 */
export type HerdrOpenCalls = { run: Run; isFile: (path: string) => Promise<boolean> }

/**
 * What an open did. `isShown`: the panel shows. `mayBeShown`: it shows, or a split that named no pane may have opened
 * it, so a host that opens the panel once does not open it again.
 */
export type HerdrOpened = { isShown: boolean; mayBeShown: boolean; text: string }

type Ran = Awaited<ReturnType<Run>>

/**
 * Where the terminal sits in `herdr-app ls`, which lists each space's tabs and their terminals: its pane, the other
 * terminals of its tab, and every terminal's pane. Remote spaces name a machine.
 */
function placeOf(
  ls: string,
  terminal: string,
): { pane: string; tabTerminals: string[]; terminalPanes: string[] } | null {
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
  try {
    const spaces = list<{ machine?: unknown; tabs?: unknown }>((JSON.parse(ls) as { spaces?: unknown })?.spaces)
    const tabs = spaces
      .filter(space => space?.machine == null)
      .flatMap(space => list<{ terminals?: unknown }>(space.tabs))
      .map(tab => list<{ terminal?: unknown; pane?: unknown }>(tab?.terminals))
    const rows = tabs.find(tab => tab.some(row => row?.terminal === terminal)) ?? []
    const pane = rows.find(row => row?.terminal === terminal)?.pane
    const others = rows.filter(row => row?.terminal !== terminal)
    const texts = (values: unknown[]) => values.filter((v): v is string => typeof v === 'string' && v !== '')

    return typeof pane === 'string' && pane
      ? {
          pane,
          tabTerminals: texts(others.map(row => row?.terminal)),
          terminalPanes: texts(tabs.flat().map(row => row?.pane)),
        }
      : null
  } catch {
    return null
  }
}

/** A field of the JSON object a command printed, or null. */
function printed(r: Ran, field: string): unknown {
  try {
    return (JSON.parse(r.stdout) as Record<string, unknown> | null)?.[field] ?? null
  } catch {
    return null
  }
}

function printedText(r: Ran, field: string): string | null {
  const value = printed(r, field)

  return typeof value === 'string' && value ? value : null
}

/** Why a command failed, in one line: the `{ "error" }` it prints, else its stderr or exit code. */
function failure(r: Ran): string {
  if (r.code === TIMED_OUT_CODE) return `it did not answer within ${HERDR_APP_TIMEOUT_MS / 1000} s`
  const why = printedText(r, 'error') ?? (r.stderr.trim() || `exit ${r.code}`)

  return why.split('\n')[0]!.trim()
}

const runFor = (calls: HerdrOpenCalls, argv: string[]) => calls.run(argv, { cwd: '/', timeoutMs: HERDR_APP_TIMEOUT_MS })

/** `calls` whose commands share `budgetMs`: each gets what is left, and one past it fails unrun, as unstartable. */
function withinBudget(calls: HerdrOpenCalls, budgetMs: number): HerdrOpenCalls {
  const until = Date.now() + budgetMs

  return {
    ...calls,
    run: (argv, opts) => {
      const left = until - Date.now()
      if (left <= 0) return Promise.resolve({ code: UNSTARTABLE_CODE, stdout: '', stderr: 'the open ran out of time' })
      return calls.run(argv, { ...opts, timeoutMs: Math.min(opts.timeoutMs, left) })
    },
  }
}

/** Runs `args` with the first of `commands` that starts, or resolves null when none does. */
async function firstStarted(calls: HerdrOpenCalls, commands: readonly string[], args: string[]) {
  for (const command of commands) {
    const r = await runFor(calls, [command, ...args])
    if (r.code !== UNSTARTABLE_CODE) return { command, r }
  }

  return null
}

/** The pane the `inbox.panel` label of `terminal` names, read with `hc get --json`, or null. */
async function labelledPanel(
  calls: HerdrOpenCalls,
  target: AppTerminal,
  terminal = target.terminal,
): Promise<string | null> {
  const got = await firstStarted(calls, target.hc, ['get', terminal, '--json'])
  const labels = got?.r.code === 0 ? printed(got.r, 'labels') : null
  const pane = labels && typeof labels === 'object' ? (labels as Record<string, unknown>)[PANEL_LABEL] : null

  return typeof pane === 'string' && pane ? pane : null
}

/** Sets the terminal's `inbox.panel` label, or removes it when `pane` is empty. */
const labelPanel = (calls: HerdrOpenCalls, target: AppTerminal, pane: string) =>
  firstStarted(calls, target.hc, ['label', target.terminal, `${PANEL_LABEL}=${pane}`])

/** Whether the Herdr app home holds the inbox mod, which `pane.split` needs. */
export function hasHerdrMod(isFile: HerdrOpenCalls['isFile'], target: AppTerminal): Promise<boolean> {
  const { appHome } = target

  return appHome ? isFile(joinPath(appHome, 'mods', 'inbox', 'main.js')).catch(() => false) : Promise.resolve(false)
}

const noModWhy = (target: AppTerminal) =>
  `the Herdr app has no inbox mod in ${target.appHome ? joinPath(target.appHome, 'mods') : 'its settings folder/mods'}`

type DoCommand = (command: string, args: Record<string, unknown>) => Promise<Ran>

/**
 * Whether a pane is still in the window, read with a resize by 0 px, which moves nothing and leaves focus alone.
 * Only `no pane` says it is gone, so a failure for any other reason, such as a pane in a tab not shown, counts as there.
 */
async function isPaneThere(doCommand: DoCommand, pane: string): Promise<boolean> {
  const r = await doCommand('pane.resize', { pane, direction: 'right', px: 0 })

  return r.code === 0 || !NO_PANE.test(printedText(r, 'error') ?? '')
}

/**
 * Opens the Herdr look to the right of the host's app terminal, with `pane.split` and the `inbox` mod, whose `beside`
 * prop names the terminal so the look can find its own pane by the terminal's `inbox.panel` label. When the
 * terminal's `inbox.panel` label, or else `remembered`, names a panel, it focuses that panel instead. A focus that
 * fails with `no such pane` means the panel is gone, so it splits. Any other failure leaves the panel as it is.
 * A Herdr app older than `pane.split`'s `props` refuses the split and names `props` as an unknown argument. Only then
 * does it split again without them, and that panel finds its tab as a panel opened with no props does. When that split
 * fails too, it reports why the first one did.
 *
 * An open with `takesFocus` false is one the person did not ask for. It focuses nothing it finds, and checks a known
 * panel with `isPaneThere` instead. It splits nothing when another terminal of the tab has a panel, which shows the
 * tab's focused terminal, this one included. Herdr's split focuses the new panel when its tab is shown, and has no
 * argument that keeps focus. So right after the split, when `herdr-app status` names the new panel focused, or, for a
 * split that named no pane, a new pane that is no terminal's, it focuses the pane status named before the split, or
 * else the terminal's own pane. A person who moved to another tab meanwhile stays there. The commands up to the split
 * and those after it each share a time budget, and a split the budget left no time for did not run.
 */
async function openHerdrPanel(
  allCalls: HerdrOpenCalls,
  target: AppTerminal,
  remembered: string | null,
  takesFocus: boolean,
): Promise<HerdrOpen> {
  const notOpened = (why: string): HerdrOpen => ({ is: 'not-opened', why })
  const calls = withinBudget(allCalls, BEFORE_SPLIT_BUDGET_MS)
  if (!(await hasHerdrMod(calls.isFile, target))) return notOpened(noModWhy(target))
  const ls = await firstStarted(calls, target.herdrApp, ['ls'])
  if (!ls) return notOpened(`no herdr-app started. Tried ${target.herdrApp.join(', then ')}`)
  if (ls.r.code !== 0) return notOpened(`herdr-app ls failed: ${failure(ls.r)}`)
  const place = placeOf(ls.r.stdout, target.terminal)
  if (!place) return notOpened(`herdr-app ls lists no pane for terminal ${target.terminal}`)
  const doIn =
    (within: HerdrOpenCalls): DoCommand =>
    (command, args) =>
      runFor(within, [ls.command, 'do', command, JSON.stringify(args)])
  const doCommand = doIn(calls)
  const focusedPane = async (within: HerdrOpenCalls) => {
    const status = await runFor(within, [ls.command, 'status'])
    return status.code === 0 ? printedText(status, 'focused_pane') : null
  }
  const known = (await labelledPanel(calls, target)) ?? remembered
  if (known && takesFocus) {
    const focus = await doCommand('pane.focus', { pane: known })
    if (focus.code === 0) return { is: 'focused', pane: known }
    if (printedText(focus, 'error') !== NO_SUCH_PANE) return { is: 'shown', pane: known }
    await labelPanel(calls, target, '')
  }
  if (known && !takesFocus) {
    if (await isPaneThere(doCommand, known)) return { is: 'shown', pane: known }
    await labelPanel(calls, target, '')
  }
  if (!takesFocus)
    for (const other of place.tabTerminals) {
      const panel = await labelledPanel(calls, target, other)
      if (panel && (await isPaneThere(doCommand, panel))) return { is: 'shown', pane: panel }
    }
  const focusedBefore = takesFocus ? null : await focusedPane(calls)
  const splitArgs = { direction: 'right', pane: place.pane, mod: 'inbox' }
  const splitBeside = await doCommand('pane.split', { ...splitArgs, props: { beside: target.terminal } })
  const isPropsRefused = splitBeside.code !== 0 && PROPS_REFUSED.test(failure(splitBeside))
  const split = isPropsRefused ? await doCommand('pane.split', splitArgs) : splitBeside
  const panel = split.code === 0 ? printedText(split, 'pane') : null
  const mayHaveSplit = split.code === 0 || split.code === TIMED_OUT_CODE
  const after = withinBudget(allCalls, AFTER_SPLIT_BUDGET_MS)
  if (!takesFocus && mayHaveSplit) {
    const focused = await focusedPane(after)
    const isNewFocus = focused !== null && focused !== focusedBefore
    const isTakenByPanel = panel ? focused === panel : isNewFocus && !place.terminalPanes.includes(focused)
    if (isTakenByPanel) await doIn(after)('pane.focus', { pane: focusedBefore ?? place.pane })
  }
  if (panel) {
    await labelPanel(after, target, panel)
    return { is: 'opened', pane: panel }
  }
  if (split.code === 0) return { is: 'unsure', why: 'it named no new pane' }
  if (split.code === TIMED_OUT_CODE) return { is: 'unsure', why: failure(split) }

  return notOpened(`Herdr did not split the pane: ${failure(splitBeside)}`)
}

/**
 * The one line a host shows for what its open action did. A host with an inbox of its own opens it when the panel does
 * not show, and a host without one, such as agy or the Codex CLI, only says why.
 */
function herdrOpenText(open: HerdrOpen, hasOwnInbox = true): string {
  if (open.is === 'not-opened')
    return hasOwnInbox ? `Opened the inbox here, since ${open.why}.` : `Couldn't open the inbox: ${open.why}.`
  if (open.is === 'unsure')
    return hasOwnInbox
      ? `Opened the inbox here. Herdr's split may also have opened it to the right of this terminal, but ${open.why}.`
      : `Herdr's split may have opened the inbox to the right of this terminal, but ${open.why}.`
  if (open.is === 'opened') return 'Opened the inbox in Herdr, to the right of this terminal.'

  return open.is === 'focused'
    ? 'The inbox is already open in Herdr. Focused it.'
    : 'The inbox is already open in Herdr, to the right of this terminal.'
}

/** The line a host shows when it opens its own inbox because the Herdr app home has no inbox mod. */
export const noHerdrModText = (target: AppTerminal) => herdrOpenText({ is: 'not-opened', why: noModWhy(target) })

/**
 * A host's open action in a Herdr app terminal. Each call opens the Herdr look to the right of the terminal, or
 * focuses the panel already there. It resolves with whether the panel shows, and the line that says what happened.
 * When the panel does not show, a host with its own inbox opens it and shows that line, and a host without one shows
 * why. A call made while another runs gets that call's result, so two quick presses open one panel, except that a call
 * with `takesFocus` made while one without it runs starts again once that one ends, and then focuses the panel. A call
 * with `takesFocus` false, for an open the person did not ask for, leaves the keys where they were.
 */
export function herdrPanelOpener({ hasOwnInbox = true }: { hasOwnInbox?: boolean } = {}): (
  calls: HerdrOpenCalls,
  target: AppTerminal,
  takesFocus?: boolean,
) => Promise<HerdrOpened> {
  let remembered: string | null = null
  let pending: Promise<HerdrOpened> | null = null

  const open = async (calls: HerdrOpenCalls, target: AppTerminal, takesFocus: boolean): Promise<HerdrOpened> => {
    const opened = await openHerdrPanel(calls, target, remembered, takesFocus).catch((err: unknown): HerdrOpen => ({
      is: 'not-opened',
      why: err instanceof Error ? err.message : String(err),
    }))
    if ('pane' in opened) remembered = opened.pane

    return {
      isShown: 'pane' in opened,
      mayBeShown: opened.is !== 'not-opened',
      text: herdrOpenText(opened, hasOwnInbox),
    }
  }

  let pendingTakesFocus = false
  const start = (calls: HerdrOpenCalls, target: AppTerminal, takesFocus: boolean) => {
    pendingTakesFocus = takesFocus
    const started = open(calls, target, takesFocus).finally(() => {
      if (pending === started) pending = null
    })
    pending = started
    return started
  }

  return (calls, target, takesFocus = true) => {
    if (!pending) return start(calls, target, takesFocus)
    if (pendingTakesFocus || !takesFocus) return pending
    return pending.then(() => start(calls, target, true))
  }
}
