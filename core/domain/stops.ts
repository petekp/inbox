import type { ApiError, Stop } from '../../types'

/** An API error's cause from the host's word for it. Another word or code is kept as the cause's text. */
function apiErrorOf(detail: string): ApiError {
  if (detail === 'rate_limit') return { cause: 'rate-limit', text: null }
  if (detail === 'overloaded') return { cause: 'overloaded', text: null }

  return { cause: 'other', text: detail || null }
}

/**
 * `s` with a sign-in stop at `at` when a model call it ran was refused for want of a sign-in, as `refusedForSignIn`
 * says. A turn that runs is signed in, and another stop or an earlier sign-in stop is kept.
 */
export function withSignInStop<S extends { stop: Stop | null; presence: { isTurnRunning: boolean } }>(
  s: S,
  refusedForSignIn: boolean,
  at: number,
): S {
  if (!refusedForSignIn || s.stop !== null || s.presence.isTurnRunning) return s

  return { ...s, stop: { kind: 'sign-in', apiError: null, detail: 'authentication_failed', resets: null, at } }
}

/** A stop with its `apiError`, read from `detail` when it has none, as a stop saved before `apiError` existed. */
export function withApiError(stop: Omit<Stop, 'apiError'> & { apiError?: ApiError | null }): Stop {
  const apiError =
    stop.apiError === undefined ? (stop.kind === 'api-error' ? apiErrorOf(stop.detail) : null) : stop.apiError

  return { ...stop, apiError }
}
