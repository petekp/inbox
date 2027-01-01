import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { GOAL_RESULT_ID } from '../../core/domain/goal-result'
import { canOpenPreviews } from '../../core/domain/option-previews'
import type { OtherMachine } from '../../core/domain/other-machine'
import type { RowPress } from '../../core/domain/presses'
import { OPEN_PICTURE_WORDS, OPEN_WORDS, resultPictureFit } from '../../core/view/goal-result-view'
import type { GoalResultView } from '../../core/view/goal-result-view'
import type { Session } from '../../types'
import type { Result } from '../app.contract'
import { deviceButton, deviceEffectsOf, isDeviceLink, isFilePath, NO_VIEWER_FILE } from './device-effects'
import type { DeviceEffect } from './device-effects'
import { pointFileName } from './point-pictures'
import { mayPreview } from './preview-files'
import type { AllowedAction, ViewIdentity } from './row-view'

type StatusResult = Result<'loadInbox'>['statusResult'][number]

type ResultInput = {
  state: Session
  result: GoalResultView | null
  binding: ViewIdentity
  actions: readonly string[]
  versions: ReadonlyMap<string, string>
  allowed: Map<string, AllowedAction>
  otherMachine: OtherMachine | null
  /** The paths of the files a device may ask for, by key. */
  files: Map<string, string>
}

const PRESS: RowPress = { action: 'open-result', id: GOAL_RESULT_ID }

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** What a press on a device opens there: the thing itself when it can show it, or else its picture. */
function deviceOpening(
  { opens, effects, picture }: GoalResultView,
  there: OtherMachine | null,
): { label: string; effects: DeviceEffect[] } | null {
  const own = opens === 'thing' ? deviceEffectsOf(effects) : null
  const isShown = own?.every(e => e.kind !== 'open' || !isFilePath(e.target) || mayPreview(basename(e.target)))
  if (own && isShown) return { label: OPEN_WORDS.open, effects: own }

  return picture && canOpenPreviews(there)
    ? { label: OPEN_PICTURE_WORDS.open, effects: [{ kind: 'open', target: picture.path, name: 'picture' }] }
    : null
}

/** What the met goal made, with the press that opens it on a device and the one that opens it on the session's computer. */
export function projectResult(input: ResultInput): StatusResult[] {
  const { state, result, binding, actions, versions, allowed, otherMachine, files } = input
  if (result === null) return []
  const { picture, givenAt } = result
  const version = versions.get(GOAL_RESULT_ID) ?? ''

  const isPage = result.effects.every(e => isDeviceLink(e.target))
  const isHostAble = otherMachine === null && !isPage && actions.includes(PRESS.action)
  const lastPressAt = state.lastActions[GOAL_RESULT_ID]?.at ?? null
  const hostKey = isHostAble ? sha256([binding, version, PRESS, givenAt, lastPressAt]) : ''
  if (isHostAble) allowed.set(hostKey, { press: PRESS, disabled: false })

  const device = deviceOpening(result, otherMachine)
  const key = device ? sha256([binding, version, PRESS, device.effects]) : ''
  if (device) allowed.set(key, { press: PRESS, disabled: false, localEffects: device.effects })
  if (hostKey === '' && key === '') return []

  const pictureKey =
    picture && canOpenPreviews(otherMachine) ? sha256(['result-picture', binding, picture.path, givenAt]) : ''
  if (picture && pictureKey !== '') files.set(pictureKey, picture.path)
  const fit = picture && resultPictureFit(picture, Infinity)

  return [
    {
      id: GOAL_RESULT_ID,
      version,
      picture: picture && pictureKey !== '' ? pointFileName(pictureKey, picture.path).slice(1) : '',
      wide: fit?.picture.width ?? 0,
      tall: fit?.picture.height ?? 0,
      boxWide: fit?.box.width ?? 0,
      boxTall: fit?.box.height ?? 0,
      hostKey,
      hostLabel: result.key.label,
      isHostOut: result.key.isOut === true,
      note: result.note?.text ?? '',
      isFailure: result.note?.tone === 'error',
      key,
      label: device?.label ?? result.words.open,
      ...(device ? deviceButton(device.effects) : { opensFile: false, ...NO_VIEWER_FILE, pendingText: '' }),
    },
  ]
}
