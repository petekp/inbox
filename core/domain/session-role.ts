import type { SessionRole } from './session-tree'

/** Normalizes explicit role labels (`meta-coordinator` maps to `coordinator`). */
function normalizeSessionRole(raw: string | undefined): SessionRole | null {
  const role = raw?.trim()
  if (role === 'meta-coordinator') return 'coordinator'
  if (role === 'standalone' || role === 'coordinator' || role === 'delegate') return role
  return null
}

/**
 * A terminal's role. A coordinator label wins. Otherwise a terminal that names a parent or a domain is a delegate in the
 * session tree, whatever other role its label gives. `readDelegateSession` says whether its asks go to its parent.
 */
export function inferTerminalRole(opts: {
  explicitRole?: string | null
  namesParent: boolean
  hasTask?: boolean
}): SessionRole | null {
  const explicit = normalizeSessionRole(opts.explicitRole ?? undefined)
  if (explicit === 'coordinator') return explicit
  if (opts.namesParent) return 'delegate'
  return explicit ?? (opts.hasTask ? 'delegate' : null)
}

/** Reads explicit cross-platform topology overrides from `INBOX_PARENT` and `INBOX_ROLE`. */
export function topologyFromEnv(env: Readonly<Record<string, string | undefined>>): {
  explicitParentKey: string | null
  role: SessionRole | null
} {
  const rawParent = env.INBOX_PARENT?.trim() ?? ''
  return {
    explicitParentKey: rawParent.length > 0 && !/[\u0000-\u001f]/.test(rawParent) ? rawParent : null,
    role: normalizeSessionRole(env.INBOX_ROLE),
  }
}
