import type { UiPressArgument } from 'claude-code'

import { demoReply } from './mod-demo'
import { drawnState, isPaneShown, readUi, redraw } from './mod-drawn'
import { saveCollapse } from './mod-pane-input'
import { focusOpenedField, tabShown } from './mod-pane-open'
import { forgetPaneBuilds } from './mod-pane-reuse'
import { revealRow } from './mod-pane-scroll'
import type { Mod } from './mod-ports'
import { runPress } from './mod-press-run'
import { currentOwner, isCurrent } from './mod-sessions'
import { typedChanged } from './mod-typed-words'
import { paneState } from './mod-state'
import { applyUiEvents, hostFactsOf, isReadWake, undoStepAt, withPaneShown } from './mod-ui'
import { openFields } from '../pane/pane-keys'
import { choicesListed } from '../../core/runtime/session-presence'
import { choicesInView } from '../../core/view/choice-lines'
import type { SessionView } from '../../core/view/session-view'
import { withTypedWords } from '../../core/view/typed-words'
import type { TypedWords } from '../../types'
import { earliestOf } from '../../core/view/timing'
import { keptUiStates, restoredUi, withoutDemo } from '../../core/view/ui-controller'
import { nextWakeAt } from '../../core/view/ui-controller-clock'
import { leftAtOf } from '../../core/view/ui-controller-tabs'
import { freshUi, type UiCommand, type UiEvent, type UiState } from '../../core/view/ui-controller-types'

type UiLoopCalls = Pick<
  Mod,
  | 'atoms'
  | 'writeSession'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'commands'
  | 'herdr'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'tellAway'
  | 'lookForNamed'
  | 'hostOf'
  | 'fetchPrs'
>

/** Runs `work` after every batch already queued for the controller, so no two read and save its state at once. */
function inUiQueue<T>(work: () => Promise<T>): Promise<T> {
  const run = paneState.uiQueue.then(work)
  paneState.uiQueue = run.then(
    () => undefined,
    () => undefined,
  )

  return run
}

/** The part of `ui` that a change to saves and redraws. `paneState` keeps the rest, which no look draws. */
const savedPart = ({ listInput: _, choiceLines: __, ...saved }: UiState) => JSON.stringify(saved)

/** What to tell the controller when the choices it counts as in view are not those the surfaces last drew in view. */
export const untoldInView = (ui: UiState): UiEvent[] => choicesInView(ui, [...paneState.choicesInView.values()].flat())

/**
 * Runs `events` through the shared controller on the drawn view, one batch at a time, saves its state, and runs its
 * commands. A press carries the rows and PR heads the pane last painted, which can be older than the saved session.
 * `'read'` reads what the drawn session says about its host. A press's `surface` reaches its commands. Gives the
 * commands it started.
 */
export function sendUi(m: UiLoopCalls, events: (UiEvent | 'read')[], surface?: UiPressArgument['surface']) {
  const editing = events.some(e => e !== 'read' && e.type === 'edit-draft')
  const owner = editing ? currentOwner() : null
  return inUiQueue(async () => (owner && !isCurrent(owner) ? [] : applyUi(m, events, surface)))
}

async function applyUi(
  m: UiLoopCalls,
  events: (UiEvent | 'read')[],
  surface?: UiPressArgument['surface'],
): Promise<readonly UiCommand[]> {
  const [drawn, isPaneShownNow] = await Promise.all([drawnState(m), isPaneShown(m)])
  const isPaneOpen = isPaneShownNow && paneState.loadingRevision === null
  const host = hostFactsOf(drawn)
  const synced = withPaneShown(events, drawn.ui, isPaneOpen)
  const all = synced.map((event): UiEvent => (event === 'read' ? { type: 'read', host } : event))
  const painted = paneState.paintedVersions
  const isPaintedHere = painted !== null && isCurrent(painted.owner)
  const view = isPaintedHere ? { ...drawn.view, drawnVersions: painted.versions } : drawn.view
  const applied = applyUiEvents(drawn.ui, view, all, drawn.now)
  paneState.listInput = applied.ui.listInput
  paneState.choiceLines = { lines: applied.ui.choiceLines }
  paneState.nextPressId = applied.ui.nextPressId
  if (savedPart(applied.ui) !== savedPart(drawn.ui)) await m.atoms.ui.update(() => applied.ui)
  typedChanged(m, drawn.ui, applied.ui, surface === 'desktop')
  scheduleUiWake(m, applied.ui, drawn.view, applied.nextWakeAt, drawn.now)
  for (const c of applied.commands) void runUiCommand(m, c, surface).catch(() => undefined)
  // A draw can show a choice before the batch that lists it, and listing one redraws nothing. Other batches tell nothing
  // here: the controller keeps nothing it is told while the list is shut, so each would bring on the next without end.
  const listedBefore = drawn.ui.choiceLines ?? {}
  const hasListedChoice = Object.keys(applied.ui.choiceLines ?? {}).some(id => !(id in listedBefore))
  const untold = hasListedChoice ? untoldInView(applied.ui) : []
  if (untold.length > 0) void m.sendUi(untold).catch(() => undefined)

  return applied.commands
}

/** Keeps the one timer at the controller's next wake, or the terminal's next Undo step when that comes first. */
function scheduleUiWake(m: UiLoopCalls, ui: UiState, view: SessionView, wakeAt: number | null, now: number) {
  const undoStep = paneState.drawsTerminal && ui.shownSince !== null ? undoStepAt(view, now) : null
  const at = earliestOf([wakeAt, undoStep])
  const isRead = at !== null && isReadWake(ui, view, at, now)
  const wake = paneState.uiWake
  if (wake !== null && wake.at === at && wake.isRead === isRead) return
  wake?.timer.cancel()
  paneState.uiWake = null
  if (at === null) return
  try {
    paneState.uiWake = { at, isRead, timer: m.clock.after(Math.max(0, at - now), () => void wakeUi(m)) }
  } catch {
    // An earlier mod can refuse the timer. The terminal's next render then starts it again.
  }
}

/** A terminal render draws the last frame, and starts the timer again when it died, as when the engine refused it. */
export function landTerminalFrame(m: UiLoopCalls, ui: UiState, view: SessionView, now: number) {
  paneState.drawsTerminal = true
  paneState.isTerminalFrameLanded = true
  const wake = paneState.uiWake
  if (wake === null || wake.at < now) scheduleUiWake(m, ui, view, nextWakeAt(ui, view, now), now)
}

/** A wake reads the view again when it changed on the clock, and otherwise only draws the next frame or step. */
async function wakeUi(m: UiLoopCalls) {
  const isRead = paneState.uiWake?.isRead === true
  paneState.uiWake = null
  const isFrameDrawing = paneState.drawsTerminal && !paneState.isTerminalFrameLanded
  if (!isRead && isFrameDrawing) return
  await m.sendUi([isRead ? 'read' : { type: 'tick' }])
  if (isRead) {
    await redraw(m)
    return
  }
  if (!paneState.drawsTerminal) return
  paneState.isTerminalFrameLanded = false
  await m.atoms.runningFrame.update(n => n + 1)
}

/** Marks each choice the agent made alone whose own line the pane showed for long enough. The sample saves none. */
async function saveChoicesListed(m: UiLoopCalls, ids: string[]) {
  const owner = currentOwner()
  if (await m.atoms.demo.read()) return
  await m.commit(owner, s => choicesListed(s, ids))
}

async function runUiCommand(m: UiLoopCalls, c: UiCommand, surface?: UiPressArgument['surface']) {
  if (c.kind === 'press') await runPress(m, c.pressId, c.press, c.holds, surface, c.when)
  else if (c.kind === 'save-collapse') await saveCollapse(m, c.id, c.isCollapsed).then(() => m.sendUi(['read']))
  else if (c.kind === 'read') await m.sendUi(['read'])
  else if (c.kind === 'choices-listed') await saveChoicesListed(m, c.ids)
  else if (c.kind === 'focus-field') await focusOpenedField(m, c.id)
  else if (c.kind === 'reveal') await revealRow(m, c.tab, c.id, c.closedId, c.isOpening)
  else if (c.kind === 'tab-shown') await tabShown(m, c.tab)
  else await demoReply(m, c.pressId)
}

/** Keeps the leaving conversation's state among the others kept, and starts the pane over, closed, on the same tab. */
export function leaveUi(m: UiLoopCalls, id: string) {
  return inUiQueue(async () => {
    const [ui, now] = await Promise.all([readUi(m), m.clock.now()])
    const left = { ...withoutDemo(ui), leftAt: leftAtOf(ui, now), shownSince: null }
    paneState.keptUi = keptUiStates({ ...paneState.keptUi, [id]: { ui: left, shownAt: now } }, null, now)
    paneState.listInput = null
    paneState.choiceLines = null
    forgetPaneBuilds()
    await m.atoms.ui.update(() => freshUi(ui.config, ui.tab))
  })
}

/** Gives the pane the words a session saved once the store reads it again, beside those typed meanwhile. */
export function bringTypedBack(m: UiLoopCalls, typed: TypedWords | null | undefined) {
  return inUiQueue(() => m.atoms.ui.update(ui => (ui ? withTypedWords(ui, typed) : ui)))
}

/**
 * Gives the pane's state `change`, then runs `replaceRows`, which puts other rows under it, with no event between. The
 * pane then starts over, closed, with the words `change` left.
 */
export function changeUiWithRows(
  m: UiLoopCalls,
  change: (ui: UiState) => UiState,
  replaceRows: () => Promise<unknown>,
) {
  return inUiQueue(async () => {
    await m.atoms.ui.update(ui => (ui ? change(ui) : ui))
    openFields.clear()
    await replaceRows()
    await applyUi(m, [{ type: 'reset' }])
  })
}

/**
 * Takes the state kept for conversation `id`, else goes on from the current one with the words `typed` its session
 * saved. No press's answer survives a load. The pane opens on the conversation once the load ends. A pane that stayed
 * open while the mod loaded again was in view until now, so it keeps its tab.
 */
export function enterUi(m: UiLoopCalls, id: string, typed: TypedWords | null | undefined) {
  return inUiQueue(async () => {
    const { [id]: kept, ...others } = paneState.keptUi
    paneState.keptUi = others
    const [current, now] = await Promise.all([readUi(m), m.clock.now()])
    const ui = restoredUi(kept?.ui ?? withTypedWords(current, typed))
    paneState.nextPressId = Math.max(paneState.nextPressId, ui.nextPressId)
    openFields.clear()
    paneState.choiceLines = null
    await m.atoms.ui.update(() => ({ ...ui, leftAt: leftAtOf(ui, now), shownSince: null }))
  })
}
