export const Fragment = p => ({ t: 'Fragment', p, k: p.children })
const el = name => p => ({ t: name, p: p ?? {}, k: p?.children })
export const h = (type, props, ...kids) =>
  type({ ...(props ?? {}), ...(kids.length ? { children: kids.length === 1 ? kids[0] : kids } : {}) })
export const elements = Object.fromEntries(
  ['Box', 'Text', 'Button', 'Link', 'Markdown', 'Input', 'Client', 'Svg'].map(n => [n, el(n)]),
)
export const atom = (ref, initial) => ({ ref, initial })
const id = r => r.plugin + '/' + r.key
export const read = async ($, a) => {
  const s = $.__state.get(id(a.ref))
  return s ? s.value : a.initial
}
export const update = async ($, a, change) => {
  const was = $.__state.get(id(a.ref))
  const value = change(was ? was.value : a.initial)
  if (was && was.value === value) return value
  $.__state.set(id(a.ref), { value, version: (was?.version ?? 0) + 1 })
  $.__changed()
  return value
}
