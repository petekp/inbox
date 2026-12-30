import { basename } from 'node:path'
import { feedbackText } from '../../core/view/feedback'
import { pendingResult } from '../../core/view/pressed'
import type { Effect } from '../../core/view/press-reducer'
import { opensInViewer } from './preview-files'

/** An open or copy that a device can do for the person, with no message to the agent. */
export type DeviceEffect = Exclude<Effect, { kind: 'send' }>

export function isDeviceLink(target: string): boolean {
  try {
    const url = new URL(target)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

/** Whether `target` is a path on the agent's computer, not a link. */
export const isFilePath = (target: string) => !/^[a-z][a-z0-9+.-]*:/i.test(target)

/** The opens and copies in `effects`, or null when there are none or a device cannot do them all. */
export function deviceEffectsOf(effects: readonly Effect[]): DeviceEffect[] | null {
  const own = effects.filter((effect): effect is DeviceEffect => effect.kind !== 'send')
  const canDoAll = own.every(
    effect =>
      effect.kind === 'copy' ||
      (effect.kind === 'copy-file' && isFilePath(effect.path)) ||
      (effect.kind === 'open' && (isDeviceLink(effect.target) || isFilePath(effect.target))),
  )

  return own.length > 0 && own.length === effects.length && canDoAll ? own : null
}

/** Whether a press opens one file, and at most copies besides, so a browser can open its tab during the tap. */
const opensOneFile = (effects: readonly Effect[]) =>
  effects.filter(effect => effect.kind === 'open' && isFilePath(effect.target)).length === 1 &&
  effects.filter(effect => effect.kind !== 'copy').length === 1

export const NO_VIEWER_FILE = { viewerFile: '', viewerName: '' }

/** The picture or PDF a press opens in the iPhone's own viewer, when it does nothing else. */
export function viewerFileOf([effect, ...others]: readonly Effect[]): typeof NO_VIEWER_FILE {
  if (effect?.kind !== 'open' || others.length > 0 || !isFilePath(effect.target)) return NO_VIEWER_FILE
  const viewerFile = basename(effect.target)
  return opensInViewer(viewerFile) ? { viewerFile, viewerName: effect.name } : NO_VIEWER_FILE
}

/** What a button says of the opens and copies it does, before and during the press. */
export const deviceButton = (effects: readonly DeviceEffect[]) => ({
  opensFile: opensOneFile(effects),
  ...viewerFileOf(effects),
  pendingText: feedbackText({ is: 'local', result: pendingResult([...effects], 0) }, 'codex'),
})
