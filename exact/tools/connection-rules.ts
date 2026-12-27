import { REPLIES_KEPT } from '../connection-copy'

export const FOREGROUND_GRACE_MS = 2000
export const POLL_LIVE_MS = 1000
export const RETRY_FAST_MS = 3000
export const RETRY_MEDIUM_MS = 8000
export const RETRY_SLOW_MS = 15000
export const POLL_RECEIPT_MS = 500
export const RETRY_FAST_LIMIT = 3
export const RETRY_SLOW_LIMIT = 8

const CACHED_REASON_PREFIX = 'cached:'
const CACHED_DIRECTORY_MARKER = 'Showing the last loaded sessions.'

export type ConnectionInput = {
  selectedSession: string
  pageCurrent: boolean
  pageVisible: boolean
  pageOnLine: boolean
  originKnown: boolean
  localApi: boolean
  matchingInbox: boolean
  inboxConnected: boolean
  inboxConnectionState: string
  inboxRunning: boolean
  inboxFailureText: string
  inboxPending: boolean
  inboxFailed: boolean
  inboxFailReason: string
  inboxFailMessage: string
  lastInboxReason: string
  lastInboxMessage: string
  dirCurrent: boolean
  dirEmpty: boolean
  dirPending: boolean
  dirFailed: boolean
  dirError: string
  dirFailReason: string
  dirFailMessage: string
  lastDirReason: string
  lastDirMessage: string
  draftsFailed: boolean
  verifiedSession: string
  foregroundReconnecting: boolean
  retryStep: number
  receiptId: string
  receiptPending: boolean
}

export type ConnectionView = {
  isOffline: boolean
  isVisible: boolean
  isOnline: boolean
  isCachedFailure: boolean
  helperAnswered: boolean
  helperFailed: boolean
  disconnected: boolean
  label: string
  readError: string
  dirError: string
  canRetry: boolean
  pageReportsOutage: boolean
  isSessionListUnread: boolean
  pollLive: boolean
  retryFast: boolean
  retryMedium: boolean
  retrySlow: boolean
  pollReceipt: boolean
  heartbeatActive: boolean
}

/** Whether returning to the foreground should hold presses and show "Reconnecting…" until a fresh read lands. */
export function shouldForegroundReconnect(input: {
  matchingInbox: boolean
  inboxConnected: boolean
  isOffline: boolean
  lastGoodReadAt: number
  nowMs: number
}): boolean {
  if (!input.matchingInbox || !input.inboxConnected || input.isOffline) return false
  return input.lastGoodReadAt === 0 || input.nowMs - input.lastGoodReadAt >= FOREGROUND_GRACE_MS
}

/** Next backoff step after a retry attempt, capped at the slow retry tier. */
export function nextRetryStep(retryStep: number): number {
  return retryStep < RETRY_SLOW_LIMIT ? retryStep + 1 : RETRY_SLOW_LIMIT
}

/** Computes the client's connection status, error text, and polling/retry gates from contract state and resources. */
export function planConnection([input]: [ConnectionInput]): ConnectionView {
  const isVisible = !input.pageCurrent || input.pageVisible
  const isOffline = input.pageCurrent && !input.pageOnLine && input.originKnown && !input.localApi
  const isOnline = !isOffline

  const isCachedFailure = input.matchingInbox && input.inboxConnectionState.startsWith(CACHED_REASON_PREFIX)
  const cachedReason = isCachedFailure ? input.inboxConnectionState.slice(CACHED_REASON_PREFIX.length) : ''

  const hasSession = input.selectedSession !== ''
  const effectiveInboxReason = input.inboxFailed
    ? input.inboxFailReason
    : cachedReason !== ''
      ? cachedReason
      : input.lastInboxReason
  const effectiveInboxMessage = input.inboxFailed
    ? input.inboxFailMessage
    : isCachedFailure
      ? input.inboxFailureText
      : input.lastInboxMessage

  const cachedDirFailure = input.dirError.includes(CACHED_DIRECTORY_MARKER)
  const effectiveDirReason = input.dirFailed ? input.dirFailReason : input.lastDirReason
  const effectiveDirMessage = input.dirFailed
    ? input.dirFailMessage
    : input.lastDirMessage !== ''
      ? input.lastDirMessage
      : input.dirError

  const hasInboxFailure =
    input.inboxFailed || isCachedFailure || input.lastInboxReason !== '' || input.lastInboxMessage !== ''
  const hasDirFailure = input.dirFailed || cachedDirFailure || input.lastDirReason !== '' || input.lastDirMessage !== ''

  const helperFailed = isOffline || (hasSession ? hasInboxFailure : hasDirFailure)
  const helperAnswered = !isOffline && !helperFailed && (hasSession ? input.matchingInbox : input.dirCurrent)
  const sessionLive =
    hasSession &&
    helperAnswered &&
    input.inboxConnected &&
    input.verifiedSession === input.selectedSession &&
    !input.foregroundReconnecting
  const disconnected = !sessionLive

  const activeReason = hasSession ? effectiveInboxReason : effectiveDirReason
  const versionError = activeReason === 'helper-version' || activeReason === 'app-version'
  const accessRefused = activeReason === 'access-refused'
  const notPaired = activeReason === 'not-paired'
  const activePending = hasSession ? input.inboxPending : input.dirPending

  let label: string
  if (versionError) {
    label = 'Update needed'
  } else if (accessRefused) {
    label = 'No access'
  } else if (notPaired) {
    label = 'Not paired'
  } else if (isOffline) {
    label = 'Offline'
  } else if (input.foregroundReconnecting) {
    label = 'Reconnecting…'
  } else if (helperFailed) {
    label = activePending ? 'Reconnecting…' : 'Disconnected'
  } else if (!hasSession) {
    label = input.dirCurrent ? 'Connected' : 'Connecting…'
  } else if (!input.matchingInbox) {
    label = 'Connecting…'
  } else if (!input.inboxConnected) {
    if (input.inboxConnectionState === 'ended') label = 'Ended'
    else if (input.inboxConnectionState === 'unsupported') label = 'Unsupported'
    else if (input.inboxConnectionState === 'unavailable') label = 'Unavailable'
    else label = 'Disconnected'
  } else if (input.verifiedSession !== input.selectedSession) {
    label = 'Connecting…'
  } else if (input.inboxConnectionState === 'waiting') {
    label = 'Waiting for input'
  } else if (input.inboxRunning) {
    label = 'Working…'
  } else {
    label = 'Connected'
  }

  let connectionError: string
  if (isOffline) {
    connectionError = input.matchingInbox
      ? 'This device is offline. Reconnect to Wi-Fi or cellular to update. Showing the last loaded Inbox.' +
        REPLIES_KEPT
      : 'This device is offline. Reconnect to Wi-Fi or cellular to update.'
  } else if (hasSession) {
    if (hasInboxFailure) {
      connectionError = effectiveInboxMessage || 'Can’t reach your agent. Check the connection and try again.'
    } else {
      connectionError = input.matchingInbox ? input.inboxFailureText : ''
    }
  } else if (hasDirFailure) {
    connectionError = effectiveDirMessage || 'Can’t read your sessions.'
  } else {
    connectionError = input.dirError
  }
  const readError = input.draftsFailed
    ? `${connectionError.replace(REPLIES_KEPT, '')} Can’t read your saved replies. Try again.`.trim()
    : connectionError

  const dirError = isOffline
    ? 'This device is offline. Reconnect to Wi-Fi or cellular to update.'
    : effectiveDirMessage || (input.dirFailed ? 'Can’t read your sessions.' : '')

  const canRetry = helperFailed || input.draftsFailed
  const pageReportsOutage = helperFailed && connectionError !== ''
  const isSessionListUnread = dirError !== '' && input.dirEmpty

  const pollLive = isVisible && isOnline && helperAnswered && !helperFailed && !input.foregroundReconnecting
  const retriesItself = isVisible && isOnline && helperFailed && !input.inboxPending && !input.dirPending
  const retryFast = retriesItself && input.retryStep < RETRY_FAST_LIMIT
  const retryMedium = retriesItself && input.retryStep >= RETRY_FAST_LIMIT && input.retryStep < RETRY_SLOW_LIMIT
  const retrySlow = retriesItself && input.retryStep >= RETRY_SLOW_LIMIT
  const pollReceipt = input.receiptId !== '' && isVisible && isOnline && !helperFailed && !input.receiptPending
  const heartbeatActive = hasSession && isVisible && isOnline && !helperFailed

  return {
    isOffline,
    isVisible,
    isOnline,
    isCachedFailure,
    helperAnswered,
    helperFailed,
    disconnected,
    label,
    readError,
    dirError,
    canRetry,
    pageReportsOutage,
    isSessionListUnread,
    pollLive,
    retryFast,
    retryMedium,
    retrySlow,
    pollReceipt,
    heartbeatActive,
  }
}
