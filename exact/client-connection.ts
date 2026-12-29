import { record } from './client-view'
import { COPY_REFUSED, VIEW_SCHEMA } from './wire-schema'

type ConnectionProblemKind =
  | 'access-refused'
  | 'not-paired'
  | 'app-version'
  | 'helper-version'
  | 'helper-down'
  | 'helper-error'
  | 'copy-refused'
  | 'device-offline'
  | 'tailscale-off'
  | 'mac-unreachable'
  | 'tls-error'
  | 'network-error'

export class ConnectionError extends Error {
  readonly reason: ConnectionProblemKind
  readonly status: number | null
  readonly isHelperResponse: boolean
  readonly code: string

  constructor(
    reason: ConnectionProblemKind,
    message: string,
    options: { status?: number | null; isHelperResponse?: boolean; code?: string } = {},
  ) {
    super(message)
    this.name = 'ConnectionError'
    this.reason = reason
    this.status = options.status ?? null
    this.isHelperResponse = options.isHelperResponse ?? false
    this.code = options.code ?? ''
  }
}

const TAILSCALE_CGNAT = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/

export function isTailnetOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase()
    return host.endsWith('.ts.net') || TAILSCALE_CGNAT.test(host)
  } catch {
    return false
  }
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

export function helperOlderError(status: number | null = null): ConnectionError {
  return new ConnectionError(
    'helper-version',
    'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
    { status, isHelperResponse: true, code: 'helper-older' },
  )
}

export function appOlderError(status: number | null = 426, helperText = ''): ConnectionError {
  return new ConnectionError(
    'app-version',
    helperText || 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
    { status, isHelperResponse: true, code: 'client-older' },
  )
}

export function classifyHttpFailure(input: {
  status: number
  body: unknown
  isHelperHeader: boolean
  origin: string
}): ConnectionError {
  const { status, body, isHelperHeader } = input
  const bodyError = record(body) && typeof body.error === 'string' ? body.error.trim() : ''
  const code = record(body) && typeof body.code === 'string' ? body.code : ''
  const supportedSchema = record(body) && typeof body.supportedSchema === 'number' ? body.supportedSchema : null
  const fromHelper = isHelperHeader || bodyError !== ''

  if (status === 401 || status === 403)
    return new ConnectionError(
      code === 'not-paired' ? 'not-paired' : 'access-refused',
      bodyError || "This device doesn't have access to this Inbox. Check your Tailscale sign-in.",
      { status, isHelperResponse: fromHelper, code },
    )

  if (status === 426) {
    if (code === 'helper-older' || (supportedSchema !== null && supportedSchema < VIEW_SCHEMA))
      return helperOlderError(status)
    if (code === 'client-older' || (supportedSchema !== null && supportedSchema > VIEW_SCHEMA))
      return appOlderError(status, bodyError)
    return new ConnectionError(
      'app-version',
      bodyError || 'This Inbox app and the helper on your Mac are out of sync. Update to reconnect.',
      { status, isHelperResponse: fromHelper, code },
    )
  }

  if (status === 404 || status === 405 || status === 415) return helperOlderError(status)

  if (status === 400 && fromHelper && bodyError === 'Unknown view field.') return helperOlderError(status)

  if ((status === 502 || status === 503 || status === 504) && !fromHelper)
    return new ConnectionError(
      'helper-down',
      "The Inbox helper on your Mac isn't running. Start or restart it on your Mac.",
      { status, isHelperResponse: false, code },
    )

  if (code === COPY_REFUSED && bodyError)
    return new ConnectionError('copy-refused', bodyError, { status, isHelperResponse: true, code })

  if (bodyError)
    return new ConnectionError('helper-error', `The Inbox helper reported an error: ${bodyError}`, {
      status,
      isHelperResponse: true,
      code,
    })

  return new ConnectionError(
    'helper-error',
    `The Inbox helper ran into an error (HTTP ${status}). Try refreshing or check the helper log on your Mac.`,
    { status, isHelperResponse: fromHelper, code },
  )
}

export function classifyTransportFailure(error: unknown, input: { origin: string; onLine: boolean }): ConnectionError {
  if (error instanceof ConnectionError) return error
  const status = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : null
  const rawMessage = error instanceof Error ? error.message : String(error)
  if (status !== null) {
    const isProxyDown = status === 502 || status === 503 || status === 504
    const isHelper =
      typeof error === 'object' && error !== null && 'isHelperResponse' in error && error.isHelperResponse === true
    return classifyHttpFailure({
      status,
      body: isProxyDown && !isHelper ? null : rawMessage ? { error: rawMessage } : null,
      isHelperHeader: isHelper,
      origin: input.origin,
    })
  }

  const name = error instanceof Error ? error.name : ''
  const errorKind = record(error) && typeof error.kind === 'string' ? error.kind : ''
  const isLocal = isLocalOrigin(input.origin)

  if (
    !isLocal &&
    (!input.onLine ||
      /internet connection appears to be offline|data is not allowed|network is down|\boffline\b/i.test(rawMessage))
  )
    return new ConnectionError('device-offline', 'This device is offline. Reconnect to Wi-Fi or cellular to update.')

  if (
    /hostname could not be found|cannot find host|dns lookup|enotfound|eai_noname|nodename nor servname/i.test(
      rawMessage,
    )
  ) {
    if (isTailnetOrigin(input.origin))
      return new ConnectionError(
        'tailscale-off',
        'No route to your Mac. Open the Tailscale app on this device and check that it says Connected.',
      )
    return new ConnectionError(
      'network-error',
      "Can't find the Inbox server's address. Check your network and try again.",
    )
  }

  if (/certificate|ssl|tls|secure connection/i.test(rawMessage))
    return new ConnectionError(
      'tls-error',
      "Couldn't make a secure connection to your Mac. Check that Tailscale is connected and the clock is right.",
    )

  if (
    name === 'AbortError' ||
    errorKind === 'Timeout' ||
    errorKind === 'Aborted' ||
    /timed out|timeout|aborterror|aborted|could not connect to the server|network connection was lost|connection was lost|ehostunreach|enetunreach|etimedout|econnreset|econnrefused|connection refused/i.test(
      rawMessage,
    )
  ) {
    if (isLocal)
      return new ConnectionError(
        'helper-down',
        "The Inbox helper on your Mac isn't running. Start or restart it on your Mac.",
      )
    if (isTailnetOrigin(input.origin))
      return new ConnectionError(
        'mac-unreachable',
        "Your Mac isn't answering. Open the Tailscale app on this device and check that it says Connected. Your Mac also needs to be awake and running Tailscale.",
      )
    return new ConnectionError('network-error', "The Inbox server isn't answering. Check your network and try again.")
  }

  if (/failed to fetch|load failed|networkerror|fetch failed/i.test(rawMessage)) {
    if (isLocal)
      return new ConnectionError(
        'helper-down',
        "The Inbox helper on your Mac isn't running. Start or restart it on your Mac.",
      )
    if (isTailnetOrigin(input.origin))
      return new ConnectionError(
        'tailscale-off',
        'No route to your Mac. Open the Tailscale app on this device and check that it says Connected. Your Mac also needs to be awake.',
      )
    return new ConnectionError('network-error', "Can't reach the Inbox server. Check your network and try again.")
  }

  if (isLocal && /offline/i.test(rawMessage))
    return new ConnectionError(
      'helper-down',
      "The Inbox helper on your Mac isn't running. Start or restart it on your Mac.",
    )

  return new ConnectionError('helper-error', rawMessage || 'The Inbox is unavailable.')
}

/**
 * Only refuses relative-URL origin discovery permanently when the runtime rejects relative URLs or grants (native iOS).
 * Transient browser network errors must leave discovery retryable once the helper comes back.
 */
export function isPermanentDiscoveryRefusal(error: unknown): boolean {
  if (record(error) && error.kind === 'Refused') return true
  const message = error instanceof Error ? error.message : String(error)
  return /invalid url|outside the app's grants|relative url|failed to parse url/i.test(message)
}
