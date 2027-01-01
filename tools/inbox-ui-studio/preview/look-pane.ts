import { register } from '../../../hooks/register'
import { demoView } from '../../../core/view/demo'
import * as clients from 'pane-clients'
import { elements, update, read } from './claude-code.js'
import { makePaneDom } from './pane-dom.js'
declare const __host: any, __clock: any
const DEMO = { ref: { plugin: 'inbox', key: 'demo' }, initial: null }
const UI = { ref: { plugin: 'inbox', key: 'ui' }, initial: null }
const hooks: any[] = []
;(register as any)((name: string, a: any, b?: any) => {
  hooks.push(b ? { name, when: a, run: b } : { name, when: {}, run: a })
  return { catch() {} }
})
const hook = (name: string, when: any = {}) =>
  hooks.find(x => x.name === name && Object.entries(when).every(([k, v]) => x.when[k] === v)).run
__host.demo = () => demoView(__clock.now(), 'Claude')
__host.open = (root: HTMLElement, { look = 'terminal' } = {}) => {
  __host.root = root
  const stage: any = { dirty: true, draws: 0, look }
  const nothing = async () => undefined
  const store = new Map<string, string>()
  const tools = new Set<string>()
  const $: any = {
    __state: new Map(),
    __changed() {
      stage.dirty = true
    },
    plugin: { root: '/inbox' },
    session: {
      root: async () => '/demo',
      id: async () => 's1',
      version: async () => ({ version: '2.1.358', base: '2.1.358' }),
      turns: async () => [],
      messages: async () => [],
      append: nothing,
      surfaces: async () => [look],
    },
    fs: {
      exists: async () => false,
      stat: async () => {
        throw new Error('ENOENT')
      },
      read: async (p: string) => {
        if (p.endsWith('plugin.json')) return JSON.stringify({ name: 'inbox', version: __host.version })
        throw new Error('ENOENT')
      },
      write: nothing,
      list: async () => {
        throw new Error('ENOENT')
      },
    },
    process: {
      run: async () => ({ exitCode: 1, stdout: '', stderr: '' }),
      spawn: async () => {
        throw new Error('no')
      },
    },
    clock: {
      now: async () => __clock.now(),
      sleep: (ms: number) => new Promise<void>(ok => __clock.after(ms, ok)),
      after: (ms: number, f: any) => __clock.after(ms, f),
      every: (ms: number, f: any) => {
        let t: any
        const again = () => {
          t = __clock.after(ms, () => {
            f()
            again()
          })
        }
        again()
        return { cancel: () => t.cancel() }
      },
    },
    env: { get: async () => undefined },
    store: {
      get: async (k: string, o?: any) => {
        const j = store.get(k)
        const value = j === undefined ? undefined : JSON.parse(j)
        return o?.isVersioned ? { value, version: j ? j.length : 0 } : value
      },
      set: async (k: string, v: any, o?: any) => {
        store.set(k, JSON.stringify(v))
        return o ? { isSet: true, version: JSON.stringify(v).length } : undefined
      },
      delete: async (k: string) => void store.delete(k),
      keys: async () => [...store.keys()],
    },
    state: { get: async (r: any) => $.__state.get(r.plugin + '/' + r.key) ?? { value: undefined, version: 0 } },
    config: { list: async () => [{ key: 'theme', value: __host.themeName ?? 'dark' }] },
    ui: {
      log: nothing,
      open: async () => ({ isPlaced: true }),
      close: nothing,
      panes: async () => [{ id: 'inbox', title: 'Inbox', isShown: true, isFocused: false, isPlaced: true }],
      focus: async () => ({}),
      scroll: async () => ({}),
      copy: async () => ({ isCopied: true }),
      invalidate: async () => {
        stage.dirty = true
      },
      toast: nothing,
      resolve: () => (look === 'desktop' ? elements : { ...elements, Client: undefined }),
    },
    prompt: { submit: nothing },
    agent: { list: async () => [] },
    tool: {
      check: async () => 'allow',
      register: async ({ name }: { name: string }) => {
        const tool = 'mcp__inbox__' + name
        tools.add(tool)
        return { tool }
      },
      list: async () => Array.from(tools, name => ({ name })),
    },
    command: { register: async () => ({ command: 'inbox' }) },
    model: { complete: async () => ({ isAnswered: false }), fork: async () => ({ isAnswered: false }) },
  }
  if (look === 'terminal') {
    const { Client, ...rest } = elements as any
    $.ui.resolve = () => rest
  }
  const origin = { kind: 'person' }
  __host.after = (ms: number, f: any) =>
    __clock.after(ms, () => {
      if (!stage.closed) f()
    })
  __host.later = []
  __host.pressed = async (p: any, label: string) => {
    await hook('ui.press')(
      $,
      { surface: look, element: p.key ?? label, requestId: 'inbox', plugin: 'inbox', origin },
      async () => p.onPress?.({ surface: look, element: p.key ?? label }),
    )
    stage.dirty = true
  }
  __host.posted = async (key: string, data: any) => {
    await hook('ui.message')(
      $,
      { surface: look, element: key, requestId: 'inbox', plugin: 'inbox', component: 'Pane', data, message: data },
      async (e: any) => e,
    )
    stage.dirty = true
  }
  const dom = makePaneDom(look, __host, clients)
  const draw = async () => {
    const columns = Math.floor(root.clientWidth / dom.CELL),
      bodyRows = Math.floor((root.parentElement?.clientHeight || root.clientHeight) / dom.LINE)
    const e = {
      surface: look,
      plugin: 'inbox',
      component: 'Pane',
      requestId: 'inbox',
      viewport: { columns, rows: bodyRows, isFullscreen: true },
      props: {
        title: 'Inbox',
        isFocused: Boolean(__host.isFocused),
        bodyColumns: columns,
        placement: 'dock',
        scroll: { offset: 0, bodyRows: 1, contentRows: 1 },
        view: {},
      },
    }
    const tree = await hook('ui.render', { component: 'Pane' })($, e, async () => null)
    if (stage.closed) return
    __host.later = []
    const d = dom.draw(tree)
    root.replaceChildren(d)
    stage.draws++
    for (const f of __host.later.splice(0)) f()
  }
  let isDrawing = false
  stage.frame = () => {
    if (stage.closed || !stage.ready || !stage.dirty || isDrawing) return
    stage.dirty = false
    isDrawing = true
    stage.drawn = draw()
      .catch(err => __host.errors.push(String(err?.stack ?? err)))
      .finally(() => {
        isDrawing = false
      })
  }
  stage.close = () => {
    stage.closed = true
    root.replaceChildren()
  }
  stage.started = (async () => {
    await hook('command.run', { command: 'inbox' })($, {
      command: 'inbox',
      args: 'demo recording',
      origin: { kind: 'composer' },
    })
    if (__host.session) await update($, DEMO as any, () => ({ ...__host.demo(), ...__host.session }))
    stage.ready = true
    stage.dirty = true
  })().catch(err => __host.errors.push(String(err?.stack ?? err)))
  stage.setDemo = (s: any) => update($, DEMO as any, () => s)
  stage.ui = () => read($, UI as any)
  stage.setUi = (f: any) => update($, UI as any, f)
  stage.clients = dom.running
  stage.$ = $
  return stage
}
