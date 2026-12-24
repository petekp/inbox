import type { Store } from './app.contract.d.ts'

export const DEVICE_KEY_NAME = 'inbox-device-key'
const PAIR_CODE = /^[0-9]{8}$/
const KEY = /^[a-f0-9]{64}$/

/** The 8 digits of a typed code, or null when it is anything else. */
export function codeDigits(typed: string): string | null {
  const digits = typed.replace(/\s/g, '')
  return PAIR_CODE.test(digits) ? digits : null
}

/** Keeps the key this device was given at `origin`, in place of an earlier one. False when the answer holds no key. */
export function saveDeviceKey(store: Store, origin: string, key: unknown): boolean {
  if (typeof key !== 'string' || !KEY.test(key)) return false
  store.set(DEVICE_KEY_NAME, `${origin} ${key}`)
  return true
}

/** The header that proves this device is paired, only for the address that gave it the key. */
export function deviceKeyHeader(store: Store | null, origin: string): Record<string, string> {
  const [savedOrigin, key] = (store?.get(DEVICE_KEY_NAME) ?? '').split(' ')
  return savedOrigin === origin && key !== undefined ? { authorization: `Bearer ${key}` } : {}
}
