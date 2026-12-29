import '../../../codex/src/tab'
import { tabState } from '../../../codex/src/tab-state'
import { dispatch, redrawView, read } from '../../../codex/src/tab-ui'
import { viewOf } from '../../../codex/src/core'
import { makeDemo } from '../../../codex/src/server-demo'
import { demoState } from '../../../codex/src/demo'
import { NO_SYNC_INPUTS } from '../../../core/view/sync-state'
import { applyPageVariables } from '../../../codex/src/tab-page-variables'
declare const __host: any, __clock: any
const now = () => __clock.now()
const served = async (s: any, id: string, _isDemo = false, holds?: any) => {
  const inputs = { ...NO_SYNC_INPUTS, isFetchingPrs: false, turnReadFailedAt: null, isDemo: true }
  return {
    ...viewOf(s, now(), holds, inputs as any),
    source: { session: s, holds, inputs },
    thread: id,
    isFetchingPrs: false,
    isGhMissing: false,
    devPage: 'p',
    serverBuild: 'x',
  } as any
}
let made: any
const demo = () => {
  if (!made) {
    made = makeDemo({ now, comparePage: '' } as any, served)
    if (__host.session) Object.assign(made.demoOf('t'), __host.session)
  }
  return made
}
const holdsOf = (a: any) => ({
  replies: a.replies ?? {},
  drafted: a.drafted ?? [],
  discarded: a.discarded ?? {},
  shownSince: a.shownSince ?? null,
  timesAway: a.timesAway ?? [],
  listInput: a.listInput ?? null,
  undoShown: a.undoShown ?? [],
  undoOut: a.undoOut ?? [],
})
__host.rpc = async (name: string, a: any) => {
  if (name === 'inbox_view') return served(demo().demoOf('t'), 't', true, holdsOf(a))
  if (name === 'inbox_press') {
    const p = a.press
    if (p.action === 'collapse')
      return {
        view: await demo().collapseDemo('t', p.id, p.isCollapsed, holdsOf(a)),
        copy: null,
        error: null,
        note: null,
      }
    return demo().onDemoPress('t', p, 't', holdsOf(a))
  }
  return {}
}
__host.demo = () => demoState(now())
__host.setSession = (s: any) => {
  Object.assign(demo().demoOf('t'), s)
  void read()
}
__host.serve = async (m: any) => {
  if (m.method === 'ui/initialize') return { hostContext: __host.hostContext }
  if (m.method === 'tools/call') return { structuredContent: await __host.rpc(m.params.name, m.params.arguments ?? {}) }
  return {}
}
__host.stage = { frame() {}, draws: 0, dispatch, state: tabState, redrawView, read, applyPageVariables }
