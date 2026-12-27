import { KEPT_SESSIONS } from '../domain/ledger'

/** Only for values a host can recompute. Eviction must never discard a pending operation or a delivery receipt. */
export function rememberRecent<V>(cache: Map<string, V>, key: string, value: V) {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size <= KEPT_SESSIONS) return
  const oldest = cache.keys().next()
  if (!oldest.done) cache.delete(oldest.value)
}
