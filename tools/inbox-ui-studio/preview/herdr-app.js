const H = __host
export const appHome = () => '/app'
export const home = () => '/home'
export const props = () => ({ pane: 'p-inbox' })
export const panes = () => [
  { pane: 'p-inbox', tab: 'tab1', terminal: null },
  { pane: 'p-agent', tab: 'tab1', terminal: 't1' },
]
const kept = new Map()
export const shared = k => kept.get(k)
export const setShared = (k, v) => {
  kept.set(k, v)
  return null
}
export const focused = () => ({ tab: 'tab1', terminal: 't1' })
export const spaces = () => [{ active: true, tabs: [{ id: 'tab1', active: true, zoomed: false }] }]
export const terminals = () => [
  {
    address: 't1',
    title: null,
    labels: { ...H.labels },
    program: { name: 'Claude Code', shell: false },
    state: 'live',
    report: { app: 'claude-code' },
  },
]
export const theme = () => H.theme
export const settings = () => ({ zoom: 1 })
export const readTextFile = async path => (path.endsWith('glances.json') ? H.envelope() : '')
export const writeTextFile = async () => null
export const watchFolder = () =>
  Object.assign(
    new Promise(ok => {
      H.fileChanged = () => ok(['glances.json'])
    }),
    { cancel() {} },
  )
export const exec = async () => ({ code: 0, stdout: '', stderr: '' })
export const hc = async () => null
export const run = () => undefined
const herdrWindow = () => ({ active: true })
export { herdrWindow as window }

export const agents = () => []
