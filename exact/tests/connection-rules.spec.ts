import { expect, test } from 'bun:test'
import {
  FOREGROUND_GRACE_MS,
  nextRetryStep,
  planConnection,
  POLL_LIVE_MS,
  POLL_RECEIPT_MS,
  RETRY_FAST_LIMIT,
  RETRY_FAST_MS,
  RETRY_MEDIUM_MS,
  RETRY_SLOW_LIMIT,
  RETRY_SLOW_MS,
  shouldForegroundReconnect,
  type ConnectionInput,
  type ConnectionView,
} from '../tools/connection-rules'

const BASE: ConnectionInput = {
  selectedSession: 's1',
  pageCurrent: true,
  pageVisible: true,
  pageOnLine: true,
  originKnown: true,
  localApi: false,
  matchingInbox: false,
  inboxConnected: false,
  inboxConnectionState: '',
  inboxRunning: false,
  inboxFailureText: '',
  inboxPending: false,
  inboxFailed: false,
  inboxFailReason: '',
  inboxFailMessage: '',
  lastInboxReason: '',
  lastInboxMessage: '',
  dirCurrent: false,
  dirPending: false,
  dirFailed: false,
  dirError: '',
  dirFailReason: '',
  dirFailMessage: '',
  lastDirReason: '',
  lastDirMessage: '',
  draftsFailed: false,
  verifiedSession: '',
  foregroundReconnecting: false,
  retryStep: 0,
  receiptId: '',
  receiptPending: false,
}

const ACTIVE = { connected: true, connectionState: 'active' }
const LIVE: Partial<ConnectionInput> = {
  matchingInbox: true,
  inboxConnected: true,
  inboxConnectionState: 'active',
  verifiedSession: 's1',
  dirCurrent: true,
}

type DraftItem = { id: string; session: string; row: string; text: string }

function createDriver(initial: Partial<ConnectionInput> = {}, initialDrafts: DraftItem[] = []) {
  const state: ConnectionInput = { ...BASE, ...initial }
  let nowMs = 10_000
  let lastGoodReadAt = state.matchingInbox && state.inboxConnected ? nowMs : 0
  let wakeCount = 0
  const drafts = initialDrafts.map(d => ({ ...d }))
  const requests: { kind: 'inbox' | 'dir' | 'receipt' | 'heartbeat'; at: number }[] = []
  let pollElapsed = 0
  let retryElapsed = 0
  let receiptElapsed = 0
  let heartbeatElapsed = 0

  const view = (): ConnectionView => planConnection([state])
  const clearInboxErr = { inboxFailed: false, inboxFailReason: '', inboxFailMessage: '' }
  const clearDirErr = { dirFailed: false, dirFailReason: '', dirFailMessage: '' }
  const captureFailures = () => {
    if (state.inboxFailed)
      Object.assign(state, { lastInboxReason: state.inboxFailReason, lastInboxMessage: state.inboxFailMessage })
    if (state.dirFailed)
      Object.assign(state, { lastDirReason: state.dirFailReason, lastDirMessage: state.dirFailMessage })
  }
  const startDir = () => {
    captureFailures()
    Object.assign(state, clearDirErr, { dirPending: true })
    requests.push({ kind: 'dir', at: nowMs })
  }
  const startInbox = () => {
    if (state.selectedSession === '') return
    captureFailures()
    Object.assign(state, clearInboxErr, { inboxPending: true })
    requests.push({ kind: 'inbox', at: nowMs })
  }
  const refreshInbox = () => {
    captureFailures()
    if (state.matchingInbox && !state.inboxConnected) state.verifiedSession = ''
    if (!state.dirPending) startDir()
    if (state.selectedSession !== '' && !state.inboxPending) startInbox()
  }
  const reconnectNow = () => {
    state.retryStep = 0
    wakeCount += 1
    captureFailures()
    if (view().isOffline || state.inboxFailed || (state.matchingInbox && !state.inboxConnected))
      state.verifiedSession = ''
    startDir()
    if (state.selectedSession !== '') startInbox()
    if (state.receiptId !== '' && !state.receiptPending) {
      state.receiptPending = true
      requests.push({ kind: 'receipt', at: nowMs })
    }
  }
  const settleInboxFailure = (reason: string, message: string) =>
    Object.assign(state, {
      inboxPending: false,
      inboxFailed: true,
      inboxFailReason: reason,
      inboxFailMessage: message,
      lastInboxReason: reason,
      lastInboxMessage: message,
      verifiedSession: '',
      foregroundReconnecting: false,
    })
  const settleInboxCachedFailure = (reason: string, inboxFailureText: string) =>
    Object.assign(state, clearInboxErr, {
      inboxPending: false,
      matchingInbox: true,
      inboxConnected: false,
      inboxConnectionState: `cached:${reason}`,
      inboxFailureText,
      verifiedSession: '',
      foregroundReconnecting: false,
    })
  const settleInboxAnswer = (opts: {
    connected: boolean
    connectionState: string
    running?: boolean
    failure?: string
  }) => {
    lastGoodReadAt = nowMs
    Object.assign(state, clearInboxErr, {
      inboxPending: false,
      lastInboxReason: '',
      lastInboxMessage: '',
      matchingInbox: true,
      inboxConnected: opts.connected,
      inboxConnectionState: opts.connectionState,
      inboxRunning: opts.running ?? false,
      inboxFailureText: opts.failure ?? '',
      retryStep: 0,
      foregroundReconnecting: false,
      verifiedSession: opts.connected && !view().isOffline ? state.selectedSession : '',
    })
  }
  const settleDirFailure = (reason: string, message: string) =>
    Object.assign(state, {
      dirPending: false,
      dirFailed: true,
      dirFailReason: reason,
      dirFailMessage: message,
      lastDirReason: reason,
      lastDirMessage: message,
    })
  const settleDirSuccess = (dirError = '') => {
    Object.assign(state, clearDirErr, {
      dirPending: false,
      dirCurrent: true,
      dirError,
      lastDirReason: '',
      lastDirMessage: '',
    })
    if (state.selectedSession === '' && !dirError.includes('Showing the last loaded sessions.')) state.retryStep = 0
  }
  const setVisible = (visible: boolean) => {
    const returning = visible && !state.pageVisible
    state.pageVisible = visible
    if (returning && !view().isOffline) {
      if (
        shouldForegroundReconnect({
          matchingInbox: state.matchingInbox,
          inboxConnected: state.inboxConnected,
          isOffline: view().isOffline,
          lastGoodReadAt,
          nowMs,
        })
      )
        state.foregroundReconnecting = true
      reconnectNow()
    }
  }
  const setOnline = (onLine: boolean) => {
    const returning = onLine && !state.pageOnLine
    state.pageOnLine = onLine
    if (view().isOffline) Object.assign(state, { verifiedSession: '', foregroundReconnecting: false })
    if (returning && view().isVisible) reconnectNow()
  }
  const selectSession = (next: string) => {
    lastGoodReadAt = 0
    Object.assign(state, clearInboxErr, {
      selectedSession: next,
      verifiedSession: '',
      retryStep: 0,
      lastInboxReason: '',
      lastInboxMessage: '',
      matchingInbox: false,
      foregroundReconnecting: false,
    })
  }
  const advance = (ms: number, stepMs = 500) => {
    for (let left = ms; left > 0; left -= stepMs) {
      const delta = Math.min(stepMs, left)
      nowMs += delta
      const v = view()
      pollElapsed = v.pollLive ? pollElapsed + delta : 0
      if (pollElapsed >= POLL_LIVE_MS) {
        pollElapsed = 0
        refreshInbox()
      }
      const retryMs = v.retryFast ? RETRY_FAST_MS : v.retryMedium ? RETRY_MEDIUM_MS : v.retrySlow ? RETRY_SLOW_MS : 0
      retryElapsed = retryMs > 0 ? retryElapsed + delta : 0
      if (retryMs > 0 && retryElapsed >= retryMs) {
        retryElapsed = 0
        if (!state.inboxPending && !state.dirPending) {
          state.retryStep = nextRetryStep(state.retryStep)
          refreshInbox()
        }
      }
      receiptElapsed = v.pollReceipt ? receiptElapsed + delta : 0
      if (receiptElapsed >= POLL_RECEIPT_MS) {
        receiptElapsed = 0
        state.receiptPending = true
        requests.push({ kind: 'receipt', at: nowMs })
      }
      heartbeatElapsed = v.heartbeatActive ? heartbeatElapsed + delta : 0
      if (heartbeatElapsed >= 15_000) {
        heartbeatElapsed = 0
        requests.push({ kind: 'heartbeat', at: nowMs })
      }
    }
  }

  return {
    state,
    drafts,
    requests,
    view,
    getWakeCount: () => wakeCount,
    refreshInbox,
    reconnectNow,
    settleInboxFailure,
    settleInboxCachedFailure,
    settleInboxAnswer,
    settleDirFailure,
    settleDirSuccess,
    settleReceipt: () => {
      state.receiptPending = false
    },
    setVisible,
    setOnline,
    selectSession,
    advance,
  }
}

test('keeps failure reason and message across retries for uncached inbox and session list', () => {
  const macAsleep =
    "Your Mac isn't answering. Open the Tailscale app on this device and check that it says Connected. Your Mac also needs to be awake and running Tailscale."
  const driver = createDriver()
  driver.refreshInbox()
  expect(driver.view()).toMatchObject({
    label: 'Connecting…',
    readError: '',
    showAutoReconnect: false,
    showReconnecting: false,
  })

  driver.advance(10_000)
  driver.settleInboxFailure('mac-unreachable', macAsleep)
  driver.settleDirFailure('mac-unreachable', macAsleep)
  expect(driver.view()).toMatchObject({
    label: 'Disconnected',
    readError: macAsleep,
    dirError: macAsleep,
    showAutoReconnect: true,
    showReconnecting: false,
  })

  driver.advance(RETRY_FAST_MS)
  expect(driver.state).toMatchObject({ inboxPending: true, inboxFailed: false, dirPending: true, dirFailed: false })
  expect(driver.view()).toMatchObject({
    label: 'Reconnecting…',
    readError: macAsleep,
    dirError: macAsleep,
    showReconnecting: true,
    showAutoReconnect: false,
  })

  driver.advance(10_000)
  driver.settleInboxFailure('mac-unreachable', macAsleep)
  driver.settleDirFailure('mac-unreachable', macAsleep)
  expect(driver.view()).toMatchObject({ label: 'Disconnected', readError: macAsleep, dirError: macAsleep })

  driver.selectSession('s2')
  expect(driver.view()).toMatchObject({ readError: '', dirError: macAsleep })
  driver.settleDirSuccess()
  expect(driver.view().dirError).toBe('')
})

test('advances retry steps through 3s, 8s, and 15s without advancing while a request is pending', () => {
  const driver = createDriver()
  driver.refreshInbox()
  driver.settleInboxFailure('mac-unreachable', 'Mac asleep')
  driver.settleDirFailure('mac-unreachable', 'Mac asleep')

  const delays: number[] = []
  let lastSettleAt = 10_000
  const expected = [
    ...Array.from({ length: RETRY_FAST_LIMIT }, () => RETRY_FAST_MS),
    ...Array.from({ length: RETRY_SLOW_LIMIT - RETRY_FAST_LIMIT }, () => RETRY_MEDIUM_MS),
    RETRY_SLOW_MS,
    RETRY_SLOW_MS,
  ]
  for (const ms of expected) {
    const before = driver.requests.filter(r => r.kind === 'inbox').length
    driver.advance(ms - 500)
    expect(driver.requests.filter(r => r.kind === 'inbox')).toHaveLength(before)
    driver.advance(500)
    const inboxReqs = driver.requests.filter(r => r.kind === 'inbox')
    expect(inboxReqs).toHaveLength(before + 1)
    const latest = inboxReqs.at(-1)
    if (!latest) throw new Error('missing inbox request')
    delays.push(latest.at - lastSettleAt)
    const step = driver.state.retryStep
    driver.advance(10_000)
    expect(driver.state.retryStep).toBe(step)
    expect(driver.requests.filter(r => r.kind === 'inbox')).toHaveLength(before + 1)
    driver.settleInboxFailure('mac-unreachable', 'Mac asleep')
    driver.settleDirFailure('mac-unreachable', 'Mac asleep')
    lastSettleAt = latest.at + 10_000
  }
  expect(delays).toEqual(expected)
  expect(driver.state.retryStep).toBe(RETRY_SLOW_LIMIT)

  driver.reconnectNow()
  driver.settleInboxAnswer(ACTIVE)
  driver.settleDirSuccess()
  expect(driver.state.retryStep).toBe(0)
  expect(driver.view().pollLive).toBe(true)
})

test('stops polling, retries, receipt checks, and heartbeats while hidden', () => {
  const driver = createDriver({ ...LIVE, receiptId: 'r1' })
  expect(driver.view()).toMatchObject({ pollLive: true, pollReceipt: true, heartbeatActive: true })
  driver.setVisible(false)
  expect(driver.view()).toMatchObject({
    isVisible: false,
    pollLive: false,
    retryFast: false,
    pollReceipt: false,
    heartbeatActive: false,
  })
  const count = driver.requests.length
  driver.advance(60_000)
  expect(driver.requests).toHaveLength(count)
  driver.settleInboxFailure('mac-unreachable', 'Mac asleep')
  driver.advance(60_000)
  expect(driver.requests).toHaveLength(count)
})

test('holds presses as Reconnecting on foreground return after 2s grace without flashing on quick switches', () => {
  const driver = createDriver(LIVE)
  driver.setVisible(false)
  driver.advance(FOREGROUND_GRACE_MS - 500)
  const wakes = driver.getWakeCount()
  driver.setVisible(true)
  expect(driver.getWakeCount()).toBe(wakes + 1)
  expect(driver.state.foregroundReconnecting).toBe(false)
  expect(driver.view()).toMatchObject({ label: 'Connected', disconnected: false })
  driver.settleInboxAnswer(ACTIVE)
  driver.settleDirSuccess()

  driver.setVisible(false)
  driver.advance(FOREGROUND_GRACE_MS + 1000)
  driver.setVisible(true)
  expect(driver.state).toMatchObject({ foregroundReconnecting: true, inboxPending: true })
  expect(driver.view()).toMatchObject({ label: 'Reconnecting…', disconnected: true })
  driver.settleInboxAnswer(ACTIVE)
  driver.settleDirSuccess()
  expect(driver.view()).toMatchObject({ label: 'Connected', disconnected: false })

  driver.setVisible(false)
  driver.advance(FOREGROUND_GRACE_MS + 2000)
  driver.setVisible(true)
  expect(driver.view()).toMatchObject({ label: 'Reconnecting…', disconnected: true })
  driver.settleInboxFailure('mac-unreachable', 'Mac asleep')
  expect(driver.state.foregroundReconnecting).toBe(false)
  expect(driver.view()).toMatchObject({ label: 'Disconnected', disconnected: true })
})

test('reconnects on network return for remote origins and exempts local origins from offline state', () => {
  const remote = createDriver({ ...LIVE, localApi: false })
  remote.setOnline(false)
  expect(remote.view()).toMatchObject({
    isOffline: true,
    label: 'Offline',
    disconnected: true,
    pollLive: false,
    retryFast: false,
  })
  const before = remote.requests.length
  remote.setOnline(true)
  expect(remote.requests.length).toBeGreaterThan(before)
  remote.settleInboxAnswer(ACTIVE)
  remote.settleDirSuccess()
  expect(remote.view()).toMatchObject({ label: 'Connected', disconnected: false })

  remote.setVisible(false)
  remote.setOnline(false)
  const hiddenCount = remote.requests.length
  remote.setOnline(true)
  expect(remote.requests).toHaveLength(hiddenCount)
  remote.setVisible(true)
  expect(remote.requests.length).toBeGreaterThan(hiddenCount)

  const local = createDriver({ ...LIVE, localApi: true, pageOnLine: false, receiptId: 'r-local' })
  expect(local.view()).toMatchObject({
    isOffline: false,
    isOnline: true,
    label: 'Connected',
    disconnected: false,
    pollLive: true,
    pollReceipt: true,
    heartbeatActive: true,
  })
})

test('keeps polling ended, unavailable, and unsupported sessions every second without flipping their label', () => {
  for (const [stateName, expectedLabel] of [
    ['ended', 'Ended'],
    ['unavailable', 'Unavailable'],
    ['unsupported', 'Unsupported'],
  ] as const) {
    const driver = createDriver()
    driver.refreshInbox()
    driver.settleInboxAnswer({ connected: false, connectionState: stateName, failure: `${expectedLabel}.` })
    driver.settleDirSuccess()
    expect(driver.view()).toMatchObject({
      helperAnswered: true,
      helperFailed: false,
      disconnected: true,
      label: expectedLabel,
      pollLive: true,
      retryFast: false,
    })
    const before = driver.requests.filter(r => r.kind === 'inbox').length
    driver.advance(POLL_LIVE_MS)
    expect(driver.requests.filter(r => r.kind === 'inbox')).toHaveLength(before + 1)
    expect(driver.state.inboxPending).toBe(true)
    expect(driver.view().label).toBe(expectedLabel)
    driver.settleInboxAnswer({ connected: false, connectionState: stateName, failure: `${expectedLabel}.` })
    driver.settleDirSuccess()
    expect(driver.view().label).toBe(expectedLabel)
  }
})

test('uses session list failure when no session is selected and keeps Update needed on cached snapshots', () => {
  const noSession = createDriver({ selectedSession: '' })
  noSession.refreshInbox()
  expect(noSession.requests.filter(r => r.kind === 'inbox')).toHaveLength(0)
  expect(noSession.view().label).toBe('Connecting…')
  noSession.settleDirFailure('mac-unreachable', 'Mac asleep')
  expect(noSession.view()).toMatchObject({
    label: 'Disconnected',
    readError: 'Mac asleep',
    dirError: 'Mac asleep',
    showAutoReconnect: true,
    retryFast: true,
  })
  noSession.advance(RETRY_FAST_MS)
  expect(noSession.view()).toMatchObject({ label: 'Reconnecting…', readError: 'Mac asleep', showReconnecting: true })
  noSession.settleDirFailure('app-version', 'Update app to reconnect.')
  expect(noSession.view()).toMatchObject({ label: 'Update needed', readError: 'Update app to reconnect.' })
  noSession.settleDirSuccess()
  expect(noSession.view()).toMatchObject({ label: 'Connected', readError: '', pollLive: true })

  for (const reason of ['app-version', 'helper-version'] as const) {
    const cached = planConnection([
      {
        ...BASE,
        matchingInbox: true,
        inboxConnected: false,
        inboxConnectionState: `cached:${reason}`,
        inboxFailureText: 'Update to reconnect. Showing the last loaded Inbox.',
      },
    ])
    expect(cached).toMatchObject({
      isCachedFailure: true,
      helperFailed: true,
      disconnected: true,
      label: 'Update needed',
    })
    expect(cached.readError).toContain('Showing the last loaded Inbox')
  }
})

test('gates receipt polling and preserves drafts across outages, retries, and foreground returns', () => {
  const driver = createDriver({ ...LIVE, receiptId: 'rcpt-1' }, [
    { id: 'd1', session: 's1', row: 'q1', text: 'Ship option B with the migration check.' },
  ])
  const canSend = () => !driver.view().disconnected && driver.drafts.some(d => d.id === 'd1' && d.text.trim() !== '')
  expect(canSend()).toBe(true)

  driver.advance(POLL_RECEIPT_MS)
  expect(driver.requests.filter(r => r.kind === 'receipt')).toHaveLength(1)
  expect(driver.view().pollReceipt).toBe(false)
  driver.advance(POLL_RECEIPT_MS * 4)
  expect(driver.requests.filter(r => r.kind === 'receipt')).toHaveLength(1)
  driver.settleReceipt()
  expect(driver.view().pollReceipt).toBe(true)

  driver.setOnline(false)
  expect(canSend()).toBe(false)
  driver.advance(POLL_RECEIPT_MS * 4)
  expect(driver.requests.filter(r => r.kind === 'receipt')).toHaveLength(1)
  expect(driver.drafts[0]?.text).toBe('Ship option B with the migration check.')

  driver.setOnline(true)
  driver.settleInboxCachedFailure('mac-unreachable', 'Mac asleep. Showing the last loaded Inbox.')
  expect(canSend()).toBe(false)
  expect(driver.view().pollReceipt).toBe(false)
  driver.advance(RETRY_FAST_MS)
  driver.setVisible(false)
  driver.advance(FOREGROUND_GRACE_MS + 1000)
  driver.setVisible(true)
  expect(canSend()).toBe(false)

  driver.settleInboxAnswer(ACTIVE)
  driver.settleDirSuccess()
  expect(canSend()).toBe(true)
  expect(driver.drafts[0]?.text).toBe('Ship option B with the migration check.')
})

test('newest session-list failure wins in both orders between cached outage and access refusal', () => {
  const offlineList = "Can't reach your Mac. Showing the last loaded sessions."
  const denied = 'This device cannot access this Inbox.'
  const driver = createDriver({ selectedSession: '' })
  driver.settleDirSuccess(offlineList)
  expect(driver.view()).toMatchObject({ label: 'Disconnected', dirError: offlineList, readError: offlineList })
  driver.refreshInbox()
  driver.settleDirFailure('access-refused', denied)
  expect(driver.view()).toMatchObject({ label: 'No access', dirError: denied, readError: denied })
  driver.advance(RETRY_FAST_MS)
  expect(driver.state).toMatchObject({ dirPending: true, dirFailed: false })
  expect(driver.view()).toMatchObject({ label: 'No access', dirError: denied, readError: denied })
  driver.settleDirSuccess(offlineList)
  expect(driver.view()).toMatchObject({ label: 'Disconnected', dirError: offlineList, readError: offlineList })
})
