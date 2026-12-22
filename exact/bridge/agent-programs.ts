import type { ClientId } from '../../core/domain/client-features'

/** The foreground program each client runs as, keyed by the `status.app` it reports to Herdr. */
export const AGENT_PROGRAMS: Record<ClientId, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  omp: 'omp',
  antigravity: 'agy',
}
