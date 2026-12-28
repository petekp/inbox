import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { helpVersionText } from '../../core/view/help'
import { helpLegend } from '../tools/help-rules'
import { repoRoot } from '../tools/paths'
import { isScopeId } from '../view-limits'
import { selectedBinding, sessionDirectory } from './catalog'
import { currentView } from './view'
import type { Result } from '../app.contract'

async function fallbackVersion(): Promise<string> {
  try {
    const raw = await readFile(join(repoRoot, '.claude-plugin/plugin.json'), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'version' in parsed && typeof parsed.version === 'string') {
      const isNextBuild = existsSync(join(repoRoot, NEXT_BUILD_MARK))
      return helpVersionText(parsed.version, isNextBuild)
    }
  } catch {
    /* Missing or unreadable plugin manifest leaves version blank. */
  }
  return ''
}

export async function helpView(session: string): Promise<Result<'loadHelp'>> {
  let version = ''
  if (session && !isScopeId(session)) {
    const binding = await selectedBinding(session).catch(() => null)
    const current = binding ? await currentView(0, binding).catch(() => null) : null
    if (current?.envelope.version)
      version = helpVersionText(current.envelope.version, current.envelope.isNextBuild === true)
  }
  if (!version) {
    const dir = await sessionDirectory().catch(() => null)
    const live = dir?.entries.find(
      entry => !isScopeId(entry.id) && ['active', 'working', 'waiting'].includes(entry.state),
    )
    if (live) {
      const binding = await selectedBinding(live.id).catch(() => null)
      const current = binding ? await currentView(0, binding).catch(() => null) : null
      if (current?.envelope.version)
        version = helpVersionText(current.envelope.version, current.envelope.isNextBuild === true)
    }
  }
  if (!version) version = await fallbackVersion()
  return { ...helpLegend(), version }
}
