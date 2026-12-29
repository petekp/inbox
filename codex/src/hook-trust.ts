import type { HooksTrust } from '../../core/view/hooks-trust'
import { withAppServer } from './app-server'

type ListedHook = { pluginId?: string | null; trustStatus?: string }

/**
 * What the inbox's hooks need, from the hooks Codex lists. Null when none of them is the inbox's. `modified` wins over
 * `untrusted`, since an update is the likelier cause and its text says what to do.
 */
export function trustOfHooks(hooks: ListedHook[]): HooksTrust | 'trusted' | null {
  const own = hooks.filter(h => h.pluginId?.split('@')[0] === 'inbox')
  if (own.length === 0) return null
  if (own.some(h => h.trustStatus === 'modified')) return 'modified'
  if (own.some(h => h.trustStatus === 'untrusted')) return 'untrusted'

  return 'trusted'
}

/**
 * What the hooks Codex lists for `folder` say, as `trustOfHooks` reads them. `hooks/list` is a stable app-server
 * method. Null when the call cannot be made or answered in time.
 */
export function listHooksTrust(
  cli: string,
  folder: string,
  timeoutMs = 10_000,
): Promise<HooksTrust | 'trusted' | null> {
  return withAppServer(
    cli,
    async call => {
      const answer = (await call('hooks/list', { cwds: [folder] })) as { data?: { hooks?: ListedHook[] }[] } | undefined

      return trustOfHooks(answer?.data?.flatMap(d => d.hooks ?? []) ?? [])
    },
    { timeoutMs },
  )
}
