import Inbox from '../../../herdr/src/main'
import { SessionStore } from '../../../herdr/src/session-store'
import { herdrEnvelope } from '../../../core/remote/herdr-envelope'
import { demoSession } from '../../../core/view/demo'
import { SESSION_LABEL } from '../../../core/remote/herdr-labels'
import { Stage } from './herdr-stage.js'
declare const __host: any, __clock: any
__host.labels = { [SESSION_LABEL]: 'glances' }
__host.demo = () => demoSession(__clock.now(), 'Claude')
__host.envelope = () =>
  JSON.stringify(
    herdrEnvelope(
      { host: 'claude-code', agent: 'Claude', sessionId: 'glances', terminal: 't1', writtenAt: __clock.now() },
      __host.session ?? __host.demo(),
    ),
  )
__host.open = (root: HTMLElement) => {
  __host.root = root
  Inbox.store = new SessionStore()
  return new (Stage as any)(root, Inbox, undefined)
}
