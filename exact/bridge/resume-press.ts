import { createHash } from 'node:crypto'
import { takesRemoteResume } from '../../core/remote/remote-actions'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import type { Session } from '../../types'
import type { AllowedAction, ViewIdentity } from './row-view'

type ResumeSource = {
  state: Session
  /** The session as its host saved it, which that host checks the press's version against. */
  published: Session
  binding: ViewIdentity
  actions: readonly string[]
  versions: Map<string, string>
  allowed: Map<string, AllowedAction>
}

/** The press that tells the agent to continue, for a host that takes it. The Asks banner and Status send the same one. */
export async function resumePress(
  { state, published, binding, actions, versions, allowed }: ResumeSource,
  isSent: boolean,
): Promise<{ key: string; disabled: boolean } | null> {
  if (!takesRemoteResume(state, actions)) return null
  const version = await remoteRowDigest(published, 'session')
  const press = { action: 'resume', id: 'session' } as const
  const key = createHash('sha256')
    .update(JSON.stringify([binding, version, press]))
    .digest('hex')
  const disabled = isSent || state.presence.isTurnRunning
  versions.set('session', version)
  allowed.set(key, { press, disabled })

  return { key, disabled }
}
