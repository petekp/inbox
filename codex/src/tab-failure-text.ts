import { capitalized } from '../../core/domain/press-labels'
import { clipLabel } from '../../core/domain/text'

/** Why a call to the host failed, as a sentence. The host rejects with its JSON-RPC error object, not an Error. */
export function failureText(err: unknown): string {
  const message =
    typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : String(err)
  const reason =
    clipLabel(
      message
        .replace(/^(Failed|Not done): /, '')
        .replace(/\s+/g, ' ')
        .trim(),
      120,
    ) || 'No reason given'

  return capitalized(/[.!?…]$/.test(reason) ? reason : `${reason}.`)
}
