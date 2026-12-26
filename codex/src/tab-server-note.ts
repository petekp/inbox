import type { BannerKind } from '../../core/view/banners'
import type { TabView } from './core'
import { TAB_CONFIG } from './tab-config'

export type ServerNote = {
  text: string
  kind: Extract<BannerKind, 'server-gone' | 'server-load-failed' | 'server-restart-needed' | 'server-builds-differ'>
}

/** What keeps the server from running the installed build, or this page from matching the server, or null. */
export function serverNoteOf(v: TabView, isPageOld: boolean): ServerNote | null {
  if (v.isPluginFolderGone) return { text: TAB_CONFIG.goneText, kind: 'server-gone' }
  if (v.serverLoadError)
    return {
      text: `The inbox server could not load its new build, so it still runs the last one. ${v.serverLoadError}`,
      kind: 'server-load-failed',
    }
  if (v.isRestartNeeded && TAB_CONFIG.restartText)
    return { text: TAB_CONFIG.restartText, kind: 'server-restart-needed' }
  if (v.serverBuild !== SERVER_BUILD && !isPageOld)
    return { text: 'This tab and the inbox server are from different builds.', kind: 'server-builds-differ' }

  return null
}
