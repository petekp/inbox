import { createPanel } from '../../../omp/src/controller'
import { styleOf } from '../../../omp/src/theme'
import { demoState } from '../../../omp/src/demo'
import { sessionView } from '../../../core/view/session-view'
import { withCollapse } from '../../../core/view/collapse'
import { pressOn } from '../../../core/runtime/session-presses'
import { demoAfterPress, demoReplied, demoSent } from '../../../core/runtime/press-effects'
import { SETTLED_MS } from '../../../core/view/timing'
import { NO_SYNC_INPUTS } from '../../../core/view/sync-state'
import { ansiHtml } from './ansi.js'
declare const __host: any, __clock: any
const ESC = '\x1b['
const at = (code: string, end: string) => (s: string) => ESC + code + 'm' + s + ESC + end + 'm'
// omp's default theme colors, sampled by eye.
const FG: any = __host.isLight
  ? { accent: '38;2;176;120;0', statusLineSep: '38;2;150;150;150', mdCode: '38;2;30;120;110' }
  : { accent: '38;2;254;188;56', statusLineSep: '38;2;120;120;120', mdCode: '38;2;138;190;183' }
const style = styleOf({
  isLight: !!__host.isLight,
  dark: !__host.isLight,
  bold: at('1', '22'),
  inverse: at('7', '27'),
  underline: at('4', '24'),
  fg: (c: string, s: string) => at(FG[c], '39')(s),
} as any)
const now = () => __clock.now()
__host.demo = () => demoState(now())
__host.open = (root: HTMLElement) => {
  __host.root = root
  const stage: any = { dirty: true, draws: 0 }
  let state: any = { ...__host.demo(), ...(__host.session ?? {}) }
  const listeners = new Set<() => void>(),
    sent = new Map<number, any>()
  const changed = () => listeners.forEach(l => l())

  const source: any = {
    screen: async (holds: any, notes: any) => ({
      view: sessionView(state, now(), SETTLED_MS, holds, notes, false, { ...NO_SYNC_INPUTS, isDemo: true } as any),
      modelName: 'Claude Sonnet',
      isSignedIn: true,
      isGhMissing: false,
      isFetchingPrs: false,
      stop: state.stop ?? null,
      version: __host.version,
      isDemo: false,
    }),
    press: async (p: any, holds: any, id: number) => {
      const r: any = pressOn(
        state,
        p,
        now(),
        { settleWindowMs: SETTLED_MS, holds } as any,
        { comparePage: '', compareInBackground: false } as any,
      )
      if ('stale' in r) return { error: null, note: 'stale', isUnconfirmed: false }
      const after = demoAfterPress(
        { lastActions: state.lastActions, turns: state.presence } as any,
        r,
        new Set(Object.keys(holds.replies)),
      )
      state = {
        ...state,
        ledger: after.ledger,
        lastActions: after.lastActions,
        presence: { ...state.presence, ...after.turns },
      }
      const s = demoSent(r, after.turns)
      if (s) sent.set(id, s)
      changed()
      return { error: null, note: null, isUnconfirmed: false, isDemoSent: s !== null }
    },
    demoReply: (id: number) => {
      const s = sent.get(id)
      if (!s) return
      sent.delete(id)
      const d: any = demoReplied({ lastActions: state.lastActions, turns: state.presence } as any, s)
      state = { ...state, lastActions: d.lastActions, presence: { ...state.presence, ...d.turns } }
      changed()
    },
    collapse: async (id: string, is: boolean) => {
      state = withCollapse(state, id, is, now())
      changed()
    },
    resume: async () => null,
    fetchPrsWhenDue() {},
    checkDelegatesWhenDue() {},
    savedUi: async () => null,
    keepUi() {},
    shown() {},
    showedRows() {},
    onChange: (l: () => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
  const panel = createPanel({
    source,
    style,
    now,
    openedAt: now(),
    requestRender: () => {
      stage.dirty = true
    },
    close() {},
    height: () => undefined,
    timers: {
      every: (fn: any, ms: number) => {
        let t: any
        const again = () => {
          t = __clock.after(ms, () => {
            fn()
            again()
          })
        }
        again()
        return { cancel: () => t.cancel() }
      },
      after: (fn: any, ms: number) => __clock.after(ms, fn),
      stop: (t: any) => t?.cancel?.(),
    },
  } as any)
  stage.frame = () => {
    if (stage.closed || !stage.dirty) return
    stage.dirty = false
    stage.draws++
    const lines = panel.render(Math.floor(root.clientWidth / (__host.cell ?? 7.83)))
    // The panel keeps the height of its tallest tab. Leave those blank lines out.
    const bare = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '').trim() === ''
    root.innerHTML = lines
      .filter((l: string, i: number) => !(bare(l) && i > 0 && bare(lines[i - 1])))
      .map((l: string) => '<div class=line>' + (ansiHtml(l) || '&nbsp;') + '</div>')
      .join('')
  }
  stage.key = (name: string, text?: string) => panel.handleInput(name, text)
  stage.setSession = (s: any) => {
    state = { ...state, ...s }
    changed()
  }
  stage.close = () => {
    stage.closed = true
    panel.dispose()
    root.replaceChildren()
  }
  stage.started = panel.start()
  return stage
}
