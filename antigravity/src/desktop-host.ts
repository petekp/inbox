import { stat } from 'node:fs/promises'

import { preconditionsOf } from '../../core/domain/preconditions'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { startPress } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import { isTabOpen, lookOnView } from '../../core/runtime/mcp-tab'
import { reopenedOnRefusal } from '../../core/runtime/remote-command-state'
import { reconcileUpdateStatus } from '../../core/runtime/session-host'
import type { SessionHost, UpdateHost } from '../../core/runtime/session-host'
import { withAttemptsUncertain, withHolds } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withCollapse } from '../../core/view/collapse'
import { holdsOf, isMcpPress, replyTooLongError, shownRowsOf, shownTabOf } from '../../core/view/mcp-tab'
import type { McpPressReply, McpTabView } from '../../core/view/mcp-tab'
import { noteText } from '../../core/view/press-reducer'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import type { Background } from '../../node-host/background'
import { pageName, stamped } from '../../node-host/mcp-tab'
import { desktopDelivery } from './desktop-delivery'
import { blankDesktopView, buildDesktopView, makeDesktopDemo } from './desktop-view'
import type { ServerAbout } from './desktop-view'
import { appForkParent, withParent } from './fork'
import { isModelMeta, paneSessionOf } from './server-tools'
import { applyTurnEvent } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import { isTranscriptTurnEnded } from './transcript'
import { readTranscriptSteps } from './transcript-file'

const TRANSCRIPT_SETTLE_MS = 5_000
const TRANSCRIPT_TAIL_BYTES = 256 * 1024
const PANE_CLOSED_BEFORE_SEND = 'The Inbox pane closed before this was sent.'

/** Refuses the held messages of presses made before `startedAt`, whose server ended with the app. */
function refuseEarlierHeld(s: AgyState, startedAt: number, reason: string): AgyState {
  let { ledger, told } = s
  let changed = false
  const lastActions: AgyState['lastActions'] = { ...s.lastActions }
  for (const [rowId, last] of Object.entries(s.lastActions)) {
    if (last.delivery?.state !== 'held' || last.at >= startedAt) continue
    changed = true
    lastActions[rowId] = { ...last, delivery: { state: 'failed', reason } }
    ;({ ledger, told } = reopenedOnRefusal({ ledger, told }, rowId, last.at))
  }
  return changed ? { ...s, lastActions, ledger, told } : s
}

export type DesktopHostOptions = {
  currentPage: () => Promise<string>
  process: string
  startedAt: number
  about: () => ServerAbout
}

export function createDesktopHandlers({
  dir,
  now,
  after,
  comparePage,
  desktop,
  work,
  storeOf,
  hostFor,
  wake,
  wakeAfterPress,
  fetchPrsWhenDue,
  isFetchingPrs,
  isGhMissing,
  log,
}: {
  dir: string
  now: () => number
  after: (ms: number, fn: () => void) => () => void
  comparePage: string
  desktop: DesktopHostOptions
  work: Background
  storeOf: (id: string) => Pick<UpdateHost<AgyState>, 'read' | 'update' | 'exclusive'>
  hostFor: (id: string) => Omit<SessionHost<AgyState>, 'ask'>
  wake: (id: string) => Promise<void>
  wakeAfterPress: (id: string, outcome: PressOutcome) => void
  fetchPrsWhenDue: (id: string, s: AgyState, isTabShown: boolean) => void
  isFetchingPrs: (id: string) => boolean
  isGhMissing: () => boolean
  log: (text: string) => void
}) {
  const deliveries = new Map<string, ReturnType<typeof desktopDelivery<AgyState>>>()
  const inFlightSends = new Map<string, Promise<unknown>>()
  const waking = new Map<string, Promise<void>>()
  const recovered = new Map<string, Promise<void>>()
  const afterUpdateListeners = new Map<string, Set<(s: AgyState) => void>>()
  const stopListeners = new Set<() => void>()
  const RECORD_WAIT_MS = 500
  const demo = makeDesktopDemo({
    now,
    comparePage,
    currentPage: desktop.currentPage,
    about: desktop.about,
  })

  function onAfterUpdate(id: string, saved: AgyState) {
    const listeners = afterUpdateListeners.get(id)
    if (!listeners) return
    for (const listener of listeners) listener(saved)
  }

  function isAttempting(s: AgyState, deliveryId: string) {
    return s.sent.some(x => x.deliveryId === deliveryId && x.phase === 'attempting')
  }

  async function waitForRecorded(id: string, deliveryId: string): Promise<void> {
    let done = () => {}
    const waited = new Promise<void>(resolve => {
      let isSettled = false
      done = () => {
        if (isSettled) return
        isSettled = true
        resolve()
      }
    })
    const onUpdate = (saved: AgyState) => {
      if (!isAttempting(saved, deliveryId)) done()
    }
    let listeners = afterUpdateListeners.get(id)
    if (!listeners) {
      listeners = new Set()
      afterUpdateListeners.set(id, listeners)
    }
    listeners.add(onUpdate)
    stopListeners.add(done)
    const timer = setTimeout(done, RECORD_WAIT_MS)
    try {
      const current = await storeOf(id).read()
      if (!isAttempting(current, deliveryId)) done()
      await waited
    } finally {
      clearTimeout(timer)
      stopListeners.delete(done)
      listeners.delete(onUpdate)
      if (listeners.size === 0) afterUpdateListeners.delete(id)
    }
  }

  const sendKey = (id: string, deliveryId: string) => `${id}\0${deliveryId}`

  function deliveryOf(id: string) {
    const known = deliveries.get(id)
    if (known) return known
    const made = desktopDelivery<AgyState>({
      now,
      after,
      isTabOpen: (s, at) => isTabOpen(s.tabSeenAt, at),
    })
    deliveries.set(id, made)

    return made
  }

  function wakeInBackground(id: string): Promise<void> {
    const existing = waking.get(id)
    if (existing) return existing
    const started = recoverOnce(id)
      .then(() => wake(id))
      .catch(() => undefined)
      .finally(() => {
        if (waking.get(id) === started) waking.delete(id)
      })
    waking.set(id, started)
    work.track(started)
    return started
  }

  function recoverOnce(id: string): Promise<void> {
    if (id === '') return Promise.resolve()
    const existing = recovered.get(id)
    if (existing) return existing
    const run = appForkParent(dir, id)
      .then(parent =>
        storeOf(id).update(s => {
          const live = deliveries.get(id)
          const unconfirmed = withAttemptsUncertain(
            withParent(s, parent),
            x =>
              x.deliveryId === null ||
              (!inFlightSends.has(sendKey(id, x.deliveryId)) && !live?.hasDelivery(x.deliveryId)),
          )
          return refuseEarlierHeld(unconfirmed, desktop.startedAt, PANE_CLOSED_BEFORE_SEND)
        }),
      )
      .then(() => undefined)
      .catch(() => undefined)
    recovered.set(id, run)
    return run
  }

  async function viewOf(id: string, holds: Holds = NO_HOLDS, known?: AgyState): Promise<McpTabView<AgyState>> {
    const devPage = pageName(await desktop.currentPage())
    if (id === '') return blankDesktopView(now(), devPage, desktop.about())
    const delivery = deliveryOf(id)
    const saved = known && !delivery.hasQueued() ? known : await agyStore.readState(dir, id)
    const current = saved.presence.isUpdating
      ? await reconcileUpdateStatus(storeOf(id)).then(() => storeOf(id).read())
      : saved
    const pendingMessages = delivery.pendingFor(current, now())

    return buildDesktopView(current, id, now(), holds, false, {
      about: desktop.about(),
      isFetchingPrs: isFetchingPrs(id),
      isGhMissing: isGhMissing(),
      devPage,
      pendingMessages,
    })
  }

  async function reconcileTurn(id: string): Promise<void> {
    if (id === '') return
    await recoverOnce(id)
    const s = await storeOf(id).read()
    if (!s.presence.isTurnRunning) return
    if (s.turnProcess !== undefined && s.turnProcess !== desktop.process) {
      await storeOf(id).update(x =>
        x.presence.isTurnRunning && x.turnProcess === s.turnProcess
          ? applyTurnEvent(x, { kind: 'turn-cut-off', session: id }, { now: now(), isOpen: false, reply: '' }).state
          : x,
      )
      return
    }
    if (!s.transcriptPath) return
    const info = await stat(s.transcriptPath).catch(() => null)
    if (!info || now() - info.mtimeMs < TRANSCRIPT_SETTLE_MS) return
    const steps = await readTranscriptSteps(s.transcriptPath, TRANSCRIPT_TAIL_BYTES, log)
    if (!steps) return
    const minStep = s.turnStartStep ?? s.lastStepCount ?? 0
    if (!isTranscriptTurnEnded(steps, minStep)) return
    await storeOf(id).update(x =>
      x.presence.isTurnRunning && x.presence.turnsStarted === s.presence.turnsStarted
        ? applyTurnEvent(x, { kind: 'turn-cut-off', session: id }, { now: now(), isOpen: false, reply: '' }).state
        : x,
    )
  }

  async function onView(
    id: string,
    {
      demo: isDemo,
      sentTab,
      holds,
      shownRows,
    }: { demo: boolean; sentTab: ShownTab | null; holds: Holds; shownRows: Record<string, number> },
  ): Promise<McpTabView<AgyState>> {
    if (isDemo) return demo.serveDemo(id, demo.demoOf(id), holds)
    if (id === '') return viewOf('', holds)
    await reconcileTurn(id)
    const delivery = deliveryOf(id)
    const at = now()
    if (delivery.hasQueued()) {
      const before = await storeOf(id).read()
      const refused = delivery.expireIfClosed(before, at)
      for (const did of refused) {
        await inFlightSends.get(sendKey(id, did))?.catch(() => undefined)
        await waitForRecorded(id, did)
      }
    }
    const s = await storeOf(id).update(x => {
      const shownTab = sentTab ?? x.shownTab
      const looked = lookOnView(x, shownTab, at, shownRows)
      return { ...withHolds(looked, holds), tabSeenAt: at, shownTab }
    })
    delivery.noteSeen(at)
    let didWake = false
    if (!delivery.hasQueued()) {
      didWake = true
      let resolveEnqueued = () => {}
      const enqueued = new Promise<void>(resolve => (resolveEnqueued = resolve))
      const unsub = delivery.onEnqueue(() => resolveEnqueued())
      const wakeRun = wakeInBackground(id)
      await Promise.race([enqueued, wakeRun]).finally(unsub)
    }
    fetchPrsWhenDue(id, s, s.shownTab === 'prs')
    return viewOf(id, holds, didWake ? undefined : s)
  }

  async function onPress(
    id: string,
    p: RowPress | PrPress | { action: 'collapse'; id: string; isCollapsed: boolean },
    {
      demo: isDemo,
      thread,
      holds,
      when,
      pressedAt,
    }: { demo: boolean; thread: unknown; holds: Holds; when: readonly Precondition[]; pressedAt?: number },
  ): Promise<McpPressReply<AgyState>> {
    if ('action' in p && p.action === 'collapse') {
      if (isDemo) {
        const view = await demo.collapseDemo(id, p.id, p.isCollapsed, holds)
        return { view, copy: null, error: null, note: null, pendingMessages: [] }
      }
      if (id === '') {
        const view = await viewOf('', holds)
        return {
          view,
          copy: null,
          error: 'Send a message first to start this conversation.',
          note: null,
          pendingMessages: [],
        }
      }
      if (thread !== id) {
        const view = await viewOf(id, holds)
        return { view, copy: null, error: null, note: 'stale', pendingMessages: view.pendingMessages }
      }
      const view = await viewOf(id, holds, await storeOf(id).update(s => withCollapse(s, p.id, p.isCollapsed, now())))
      return { view, copy: null, error: null, note: null, pendingMessages: view.pendingMessages }
    }
    const pressInput = p as RowPress | PrPress
    if (isDemo) return demo.onDemoPress(id, pressInput, thread, holds, pressedAt)
    if (id === '') {
      const view = await viewOf('', holds)
      return {
        view,
        copy: null,
        error: 'Send a message first to start this conversation.',
        note: null,
        pendingMessages: [],
      }
    }
    const tooLong = replyTooLongError(pressInput)
    if (tooLong !== null) {
      const view = await viewOf(id, holds)
      return { view, copy: null, error: tooLong, note: null, pendingMessages: view.pendingMessages }
    }
    await recoverOnce(id)
    const started = await startPress(hostFor(id), pressInput, thread !== id, holds, undefined, when, pressedAt)
    const hasSend = started.effects?.some(e => e.kind === 'send') === true
    const deliveryId = started.deliveryId
    if (!hasSend || deliveryId === undefined || (!isPrPress(pressInput) && pressInput.action === 'undo')) {
      const outcome = await started.finish()
      wakeAfterPress(id, outcome)
      const view = await viewOf(id, holds)
      const { isUnconfirmed, wakesAfterSettle: _wakes, ...rest } = outcome
      return {
        view,
        ...rest,
        ...(isUnconfirmed ? { delivery: 'unconfirmed' as const } : {}),
        pendingMessages: view.pendingMessages,
      }
    }
    const delivery = deliveryOf(id)
    let winner: 'enqueued' | 'finished' | null = null
    let finishedOutcome: PressOutcome | null = null
    let resolveEnqueued = () => {}
    const enqueued = new Promise<void>(resolve => (resolveEnqueued = resolve))
    const unsub = delivery.onEnqueue(did => {
      if (did === deliveryId) {
        winner ??= 'enqueued'
        resolveEnqueued()
      }
    })
    const key = sendKey(id, deliveryId)
    const finished = started.finish().then(outcome => {
      finishedOutcome = outcome
      winner ??= 'finished'
      return outcome
    })
    inFlightSends.set(key, finished)
    work.track(
      finished
        .then(outcome => wakeAfterPress(id, outcome))
        .catch(() => undefined)
        .finally(() => {
          if (inFlightSends.get(key) === finished) inFlightSends.delete(key)
        }),
    )
    await Promise.race([enqueued, finished]).finally(unsub)
    const view = await viewOf(id, holds)
    const outcome = finishedOutcome as PressOutcome | null
    if (winner === 'finished' && outcome !== null) {
      const { isUnconfirmed, wakesAfterSettle: _wakes, ...rest } = outcome
      return {
        view,
        ...rest,
        ...(isUnconfirmed ? { delivery: 'unconfirmed' as const } : {}),
        pendingMessages: view.pendingMessages,
      }
    }

    return { view, copy: null, error: null, note: null, pendingMessages: view.pendingMessages }
  }

  async function onDelivery(
    id: string,
    deliveryId: string,
    outcome: SendOutcome,
    holds: Holds,
    isDemo = false,
  ): Promise<McpPressReply<AgyState>> {
    if (isDemo) {
      const view = await demo.serveDemo(id, demo.demoOf(id), holds)
      return { view, copy: null, error: null, note: null, pendingMessages: [] }
    }
    let settled = false
    if (id !== '') {
      const key = sendKey(id, deliveryId)
      settled = deliveryOf(id).report(deliveryId, outcome)
      if (settled || inFlightSends.has(key)) {
        await inFlightSends.get(key)?.catch(() => undefined)
        await waitForRecorded(id, deliveryId)
      }
    }
    const view = await viewOf(id, holds)

    return {
      view,
      copy: null,
      error:
        !settled || outcome.state === 'accepted'
          ? null
          : outcome.state === 'rejected'
            ? `Not sent: ${outcome.reason}`
            : null,
      ...(settled && outcome.state === 'unconfirmed' ? { delivery: 'unconfirmed' as const } : {}),
      note: null,
      pendingMessages: view.pendingMessages,
    }
  }

  return {
    deliveryOf,
    wakeInBackground,
    reconcileTurn,
    onSaved: (id: string, s: AgyState) => deliveries.get(id)?.onSaved(s),
    onAfterUpdate,
    onView,
    onPress,
    onDelivery,
    isAwaitingArrival: () => [...deliveries.values()].some(delivery => delivery.isAwaitingArrival()),
    stop: () => {
      for (const delivery of deliveries.values()) delivery.stop()
      for (const done of [...stopListeners]) done()
      stopListeners.clear()
      afterUpdateListeners.clear()
    },
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const text = (t: string) => ({ content: [{ type: 'text', text: t }] })

/** Routes Antigravity desktop `aux_pane` RPC tool calls (`inbox_tab_page`, `inbox_view`, `inbox_press`, `inbox_delivery`). */
export async function callDesktopTool(
  name: string,
  args: Record<string, unknown>,
  params: unknown,
  {
    currentPage,
    prepare,
    sessions,
  }: {
    currentPage: () => Promise<string>
    prepare: (id: string) => void
    sessions: {
      onDesktopView: ReturnType<typeof createDesktopHandlers>['onView']
      onDesktopPress: ReturnType<typeof createDesktopHandlers>['onPress']
      onDesktopDelivery: ReturnType<typeof createDesktopHandlers>['onDelivery']
    }
  },
) {
  if (name !== 'inbox_tab_page' && name !== 'inbox_view' && name !== 'inbox_press' && name !== 'inbox_delivery')
    return null
  if (isModelMeta(params)) return { ...text('Not done: pane tools cannot be called by the agent.'), isError: true }
  if (name === 'inbox_tab_page')
    return { ...text('Tab page'), structuredContent: { html: stamped(await currentPage()) } }
  const id = paneSessionOf(params)
  if (id === null) return { ...text('Not done: this call names no valid conversation.'), isError: true }
  if (name === 'inbox_view') {
    if (id !== '') prepare(id)
    const view = await sessions.onDesktopView(id, {
      demo: args.demo === true,
      sentTab: shownTabOf(args.tab),
      holds: holdsOf(args),
      shownRows: shownRowsOf(args),
    })
    return { ...text(args.demo === true ? 'Inbox demo' : 'Inbox view'), structuredContent: view }
  }
  if (name === 'inbox_press') {
    if (id !== '') prepare(id)
    const asked = isRecord(args.press) ? args.press : null
    const when = preconditionsOf(args.when)
    if (when === null) return { ...text('when is not a list of known checks'), isError: true }
    const isCollapse = asked?.action === 'collapse' && typeof asked.id === 'string' && asked.id !== ''
    if (!isCollapse && !isMcpPress(asked)) return { ...text('Not done: invalid press.'), isError: true }
    const p = isCollapse
      ? { action: 'collapse' as const, id: asked.id as string, isCollapsed: asked.isCollapsed === true }
      : (asked as RowPress | PrPress)
    const reply = await sessions.onDesktopPress(id, p, {
      demo: args.demo === true,
      thread: args.thread,
      holds: holdsOf(args),
      when,
      pressedAt: typeof args.pressedAt === 'number' ? args.pressedAt : undefined,
    })
    return { ...text(reply.error ?? (reply.note ? noteText() : 'Done')), structuredContent: reply }
  }
  const deliveryId = typeof args.deliveryId === 'string' ? args.deliveryId : ''
  const raw = isRecord(args.outcome) ? args.outcome : null
  const state = raw?.state
  if (deliveryId === '' || (state !== 'accepted' && state !== 'rejected' && state !== 'unconfirmed'))
    return { ...text('Not done: invalid delivery report.'), isError: true }
  const reason = typeof raw?.reason === 'string' && raw.reason ? raw.reason : 'The host refused the message.'
  const outcome = state === 'accepted' ? ({ state: 'accepted', queuedId: null } as const) : ({ state, reason } as const)
  const reply = await sessions.onDesktopDelivery(id, deliveryId, outcome, holdsOf(args), args.demo === true)
  return { ...text(reply.error ?? 'Done'), structuredContent: reply }
}
